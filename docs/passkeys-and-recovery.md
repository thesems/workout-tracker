# Passkeys, device pairing, and recovery

**Status: proposed design.** The current app uses recovery-kit pairing and account bearer tokens. Passkey authentication, PRF key wrapping, and a locked local vault are not implemented yet.

## Goal

Make passkeys the usual way to access Ramo Fitness across devices, while preserving local-first operation and a zero-knowledge relay. Keep an emergency recovery method so losing access to a passkey provider does not necessarily mean losing the encrypted history.

The intended experience is:

```text
Open Ramo Fitness
    → Choose a passkey
    → Approve Face ID / fingerprint / device PIN
    → Unlock the master key locally
    → Synchronize encrypted history
```

The operating system chooses the verification method. The website can require user verification, but cannot require Face ID specifically or receive the user's biometric data.

## Separate authentication from decryption

Passkey authentication proves permission to access the relay account. It does not, by itself, provide a secret that can decrypt the user's data.

Use WebAuthn for authentication and its optional **PRF extension** for encryption-key protection. PRF produces a repeatable secret for the same credential and input. That output stays on the client.

| Material | Purpose | Stored on relay? |
| --- | --- | --- |
| Passkey public key and credential ID | Verify authentication | Yes |
| Passkey private key | Sign authentication requests | No; managed by the authenticator/passkey provider |
| PRF output and derived wrapping key | Unlock the master data key | No |
| Encrypted master key envelope | Allow an authorized client to recover the master key | Yes |
| Plaintext master data key | Encrypt/decrypt application events | No |
| Encrypted events and trusted checkpoints | Synchronization and history verification | Yes; checkpoints must also have a trusted client-held copy |

Never send PRF outputs to the server, including inadvertently serializing them with WebAuthn extension results. A WebAuthn signature is not an encryption key.

## Keep one random master data key

Keep the existing random master key used to encrypt application events. Passkeys protect copies of that key; they do not replace it or require re-encrypting every event when another passkey is added.

For each supported passkey:

1. Evaluate PRF with a stored, reproducible input.
2. Derive a wrapping key from the PRF output using HKDF and an application-specific context.
3. Encrypt the master key with authenticated encryption and a fresh nonce.
4. Store the resulting envelope on the relay alongside the public parameters needed to unlock it.

Bind the envelope to its account, credential, and format version through authenticated metadata. Version the cryptographic format and record its algorithm and derivation parameters explicitly.

```text
Passkey + public PRF input
              │
              ▼
       Client-only PRF output
              │ HKDF
              ▼
         Wrapping key
              │ decrypt
              ▼
       Random master data key
              │ decrypt
              ▼
      Application events/files
```

Several passkeys can each protect a separate envelope containing the same master key.

## First-device setup

1. Create a relay account and register a passkey using a server-issued WebAuthn challenge.
2. Confirm PRF support and successfully evaluate it. Successful passkey registration alone is insufficient.
3. Generate the master key for a new vault, or use the existing key when upgrading an existing installation.
4. Create and upload the passkey-protected key envelope.
5. Verify that the envelope can be decrypted and unlock the expected data.
6. Offer an independent emergency recovery method.

The relay stores authentication records and encrypted key envelopes. It never receives a plaintext master key or wrapping key.

## Access from another device

### The same passkey is available

If the user's password manager makes the same credential available on another device, and PRF works there:

1. Authenticate to the relay with that passkey.
2. Retrieve its encrypted master-key envelope and public PRF parameters.
3. Evaluate PRF locally and derive the wrapping key.
4. Decrypt the master key locally.
5. Download, authenticate, and replay the encrypted event history.

No recovery-kit transfer is required for this path.

### The new device uses a different passkey

Different passkeys produce different secrets. A new credential cannot automatically decrypt an envelope created for another credential.

Provide an **Approve another device** flow:

1. The new device creates a passkey and requests enrollment.
2. An already unlocked device explicitly approves the enrollment.
3. Transfer the master key through an authenticated encrypted pairing channel, with a QR code or comparison code binding the intended devices.
4. The new device evaluates its own PRF and creates its own encrypted master-key envelope.
5. Register that envelope and credential with the account.

The pairing protocol requires a concrete security design before implementation. A server-created enrollment request alone must not grant access to the encryption key. Do not transfer the master key in plaintext or place it in a URL.

## Compatibility and fallback

Passkey authentication is supported across major platforms, but PRF availability depends on the browser, operating system, authenticator, and passkey provider. Test the actual PRF result, rather than inferring support from the platform name.

Passkey synchronization follows the provider. A credential saved in Apple Passwords does not automatically appear in Google Password Manager. Cross-device authentication is another possible access path, but ordinary cross-device sign-in does not establish that PRF will work through that path.

| Available capability | Expected behavior |
| --- | --- |
| Authentication and PRF | Sign in and unlock using the passkey |
| Authentication without PRF | Sign in, then use an approved alternative to unlock the data |
| A different PRF-capable passkey | Enroll it through an unlocked device or emergency recovery |
| No accessible passkey | Use an independent recovery method |

An unsupported PRF operation must not silently fall back to storing the plaintext master key.

Choose a stable HTTPS application domain and WebAuthn relying-party ID before rollout. Passkeys are bound to that identity; changing hosting domains needs planning.

## Emergency recovery

Keep a recovery kit initially. A future recovery-code flow could replace the file-transfer experience, but needs its own account-recovery and key-wrapping design.

Emergency recovery must address both account access and master-key recovery. Resetting authentication alone cannot decrypt a zero-knowledge vault.

Preserve trusted history checkpoints as well. Passkeys authenticate a user; they do not prove that the relay returned the complete, latest event history. The current recovery kit carries a trusted checkpoint, and removing that kit must not silently remove its integrity protection.

If every usable passkey, unlocked device, and independent recovery method is lost, the server cannot recover the encrypted data. Recovery of a synced passkey also depends on its provider's recovery process.

## Local vault protection

Adding passkey login alone does not lock the current browser database. Today, IndexedDB contains materialized plaintext data, plaintext events, and a directly usable master key.

For a locked local vault:

- Persist encrypted records and wrapped key envelopes instead of readable application data or a directly usable master key.
- Unlock the master key explicitly and keep decrypted views in memory while unlocked.
- Define lock behavior for inactivity, navigation, multiple tabs, and browser restarts.
- Prevent plaintext content from entering service-worker caches, logs, previews, or unintended exports.
- Design offline unlocking separately from online relay authentication, and test both paths on supported devices.

Closing or locking the vault should discard application references to plaintext and keys. JavaScript cannot guarantee immediate erasure of all memory copies. While unlocked, the browser still has access to decrypted data.

Application delivery remains trusted: malicious JavaScript delivered by a compromised host could capture unlocked data or invoke cryptographic operations. Passkeys and encrypted storage do not remove that trust boundary.

## Relay changes

The relay can remain application-independent. Add generic support for:

- WebAuthn registration and authentication challenges, verification, and sessions.
- Authorized enrollment and management of multiple passkey credentials per account.
- Versioned encrypted master-key envelopes associated with credentials.
- Approved device pairing and emergency recovery.

Use a reviewed WebAuthn verification implementation. Verify challenges, origin, relying-party identity, signatures, and required user verification on the server. Do not treat a client-reported authentication success as proof.

Revoking a passkey can stop future relay access, but cannot erase keys or data already obtained by that device. Restoring confidentiality after key exposure needs a separate key-rotation design; historical ciphertext encrypted with an exposed key remains exposed.

## Suggested rollout

1. Add passkey authentication while retaining recovery-kit decryption and pairing.
2. Add PRF-protected master-key envelopes and verify unlock on the target device/browser/provider combinations.
3. Add approval of additional devices and passkeys.
4. Implement encrypted local storage and explicit vault locking.
5. Keep the kit as emergency recovery; consider a recovery-code experience afterward.

For existing installations, verify the new key envelope and recovery path before removing any old usable key. Preserve existing events and pending writes during migration. Label passkey sign-in and vault locking separately until both are implemented.

## References

- [W3C WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/) — authentication, PRF, and client-side encryption considerations.
- [Google: Passkeys](https://developers.google.com/identity/passkeys) — provider synchronization and cross-device authentication.
- [Apple: Passkeys](https://developer.apple.com/passkeys/) — Face ID, Touch ID, and platform integration.
- [Yubico: Developer's guide to PRF](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html) — key wrapping and compatibility considerations. Platform tables are dated; verify support on the actual target combinations.
