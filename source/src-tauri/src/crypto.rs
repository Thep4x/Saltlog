use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{
    aead::{Aead, Payload},
    KeyInit, XChaCha20Poly1305, XNonce,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use zeroize::Zeroizing;

pub type Key = Zeroizing<[u8; 32]>;
type KeyCache = Option<([u8; 32], Key)>;
static CACHE: Mutex<KeyCache> = Mutex::new(None);
pub fn forget_key() {
    if let Ok(mut slot) = CACHE.lock() {
        *slot = None;
    }
}
pub fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| "系统随机数不可用")?;
    Ok(bytes)
}
pub fn random_id() -> Result<String, String> {
    Ok(random::<16>()?.iter().map(|n| format!("{n:02x}")).collect())
}
pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(crate) fn valid_generation(generation: &str) -> bool {
    generation.len() == 32 && generation.bytes().all(|b| b.is_ascii_hexdigit())
}

#[derive(Serialize, Deserialize)]
pub struct Vault {
    format: u8,
    kdf: String,
    m: u32,
    t: u32,
    p: u32,
    pub generation: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<String>,
    salt: String,
    check: Envelope,
}
#[derive(Serialize, Deserialize)]
pub struct Envelope {
    format: u8,
    pub device: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: u64,
    nonce: String,
    ciphertext: String,
}

impl Envelope {
    fn aad(&self, generation: &str) -> Vec<u8> {
        serde_json::to_vec(&(
            self.format,
            generation,
            &self.device,
            self.updated_at,
            &self.nonce,
        ))
        .unwrap()
    }
    pub fn seal(key: &Key, generation: &str, device: &str, data: &[u8]) -> Result<Self, String> {
        let nonce = random::<24>()?;
        let mut out = Self {
            format: 1,
            device: device.into(),
            updated_at: crate::archive::now_ms(),
            nonce: B64.encode(nonce),
            ciphertext: String::new(),
        };
        let cipher = XChaCha20Poly1305::new((&**key).into());
        let encrypted = cipher
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: data,
                    aad: &out.aad(generation),
                },
            )
            .map_err(|_| "加密失败")?;
        out.ciphertext = B64.encode(encrypted);
        Ok(out)
    }
    pub fn open(&self, key: &Key, generation: &str, expected: &str) -> Result<Vec<u8>, String> {
        if self.format != 1 || self.device != expected {
            return Err("同步文件标识异常".into());
        }
        let nonce: [u8; 24] = B64
            .decode(&self.nonce)
            .ok()
            .and_then(|v| v.try_into().ok())
            .ok_or("随机数格式无效")?;
        let encrypted = B64.decode(&self.ciphertext).map_err(|_| "密文格式无效")?;
        XChaCha20Poly1305::new((&**key).into())
            .decrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &encrypted,
                    aad: &self.aad(generation),
                },
            )
            .map_err(|_| "密文认证失败".into())
    }
}
impl Vault {
    pub fn create(pass: &str) -> Result<(Self, Key), String> {
        let generation = random_id()?;
        let salt = random::<16>()?;
        let key = derive(pass, &salt)?;
        // Format-1 clients share this historical verification payload.
        let check = Envelope::seal(&key, &generation, "vault", b"Schedule vault v1")?;
        Ok((
            Self {
                format: 1,
                rotation: None,
                kdf: "argon2id".into(),
                m: 19456,
                t: 2,
                p: 1,
                generation,
                salt: B64.encode(salt),
                check,
            },
            key,
        ))
    }
    pub fn unlock(&self, pass: &str) -> Result<Key, String> {
        if self.format != 1
            || self.kdf != "argon2id"
            || (self.m, self.t, self.p) != (19456, 2, 1)
            || !valid_generation(&self.generation)
        {
            return Err("不支持的同步空间格式".into());
        }
        let salt: [u8; 16] = B64
            .decode(&self.salt)
            .ok()
            .and_then(|v| v.try_into().ok())
            .ok_or("同步空间格式无效")?;
        let key = derive(pass, &salt)?;
        if self.check.open(&key, &self.generation, "vault").as_deref()
            != Ok(b"Schedule vault v1".as_slice())
        {
            return Err("加密口令错误或同步空间校验失败".into());
        }
        Ok(key)
    }
}
fn derive(pass: &str, salt: &[u8; 16]) -> Result<Key, String> {
    let signature: [u8; 32] = Sha256::new()
        .chain_update(salt)
        .chain_update(pass.as_bytes())
        .finalize()
        .into();
    let mut cache = CACHE.lock().map_err(|_| "密钥缓存不可用")?;
    if let Some((tag, key)) = &*cache {
        if *tag == signature {
            return Ok(key.clone());
        }
    }
    let params = Params::new(19456, 2, 1, Some(32)).map_err(|_| "派生参数无效")?;
    let mut key = Zeroizing::new([0; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(pass.as_bytes(), salt, &mut key[..])
        .map_err(|_| "密钥派生失败")?;
    *cache = Some((signature, key.clone()));
    Ok(key)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn authenticates_passphrase_payload_device_and_generation() {
        let (vault, key) = Vault::create("test").unwrap();
        assert!(vault.unlock("wrong").is_err());
        let mut e = Envelope::seal(&key, &vault.generation, "pc", b"test").unwrap();
        assert_eq!(
            e.open(&vault.unlock("test").unwrap(), &vault.generation, "pc")
                .unwrap(),
            b"test"
        );
        assert!(e.open(&key, "other", "pc").is_err());
        assert!(e.open(&key, &vault.generation, "phone").is_err());
        e.updated_at += 1;
        assert!(e.open(&key, &vault.generation, "pc").is_err());
    }
}
