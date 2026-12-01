use std::env;

/// How log lines are written to stdout.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum LogFormat {
    /// Human-readable lines, for local use.
    Text,
    /// One JSON object per line, for log collectors.
    Json,
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("missing required env var: {0}")]
    Missing(String),
    #[error("invalid value for {name}: {source}")]
    InvalidValue {
        name: String,
        source: Box<dyn std::error::Error + Send + Sync>,
    },
}

pub fn parse_env_string(name: &str, default: Option<&str>) -> Result<String, ConfigError> {
    match env::var(name) {
        Ok(val) => Ok(val),
        Err(_) => default
            .map(String::from)
            .ok_or_else(|| ConfigError::Missing(name.to_string())),
    }
}

pub fn parse_env<T>(name: &str, default: Option<T>) -> Result<T, ConfigError>
where
    T: std::str::FromStr,
    T::Err: std::error::Error + Send + Sync + 'static,
{
    match env::var(name) {
        Ok(val) => val.parse::<T>().map_err(|e| ConfigError::InvalidValue {
            name: name.to_string(),
            source: Box::new(e),
        }),
        Err(_) => default.ok_or_else(|| ConfigError::Missing(name.to_string())),
    }
}

pub fn parse_log_format() -> Result<LogFormat, ConfigError> {
    let val = parse_env_string("LOG_FORMAT", Some("text"))?;
    match val.to_lowercase().as_str() {
        "text" => Ok(LogFormat::Text),
        "json" => Ok(LogFormat::Json),
        _ => Err(ConfigError::InvalidValue {
            name: "LOG_FORMAT".to_string(),
            source: format!("unknown log format: '{val}', expected 'text' or 'json'").into(),
        }),
    }
}
