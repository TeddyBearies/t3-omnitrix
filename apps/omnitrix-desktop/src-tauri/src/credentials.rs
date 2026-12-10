use keyring::Entry;

const SERVICE_NAME: &str = "dev.teddybearies.t3-omnitrix";

pub fn get_token(account: &str) -> Result<Option<String>, String> {
    let entry = Entry::new(SERVICE_NAME, account).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn set_token(account: &str, token: &str) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, account).map_err(|e| e.to_string())?;
    if token.trim().is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry.set_password(token.trim()).map_err(|e| e.to_string())
}
