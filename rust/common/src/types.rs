use serde::{Deserialize, Serialize};

/// Header name for key version, matching TS `KEY_VERSION_HEADER`.
pub const KEY_VERSION_HEADER: &str = "odis-key-version";

/// Authentication method, matching TS `AuthenticationMethod` enum.
///
/// The TS signer accepts any string here and verifies by wallet key unless the
/// value is exactly `encryption_key`, so an unknown value must parse too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthenticationMethod {
    WalletKey,
    EncryptionKey,
    /// Any other string. Verified by wallet key.
    #[serde(other)]
    Other,
}

/// Validates a blinded phone number: must be exactly 64 characters long
/// and valid base64. Matches TS `hasValidBlindedPhoneNumberParam`.
pub fn is_valid_blinded_phone_number(value: &str) -> bool {
    use base64::Engine;
    value.len() == 64
        && base64::engine::general_purpose::STANDARD
            .decode(value)
            .is_ok()
}
