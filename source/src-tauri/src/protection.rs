#[cfg(windows)]
pub(crate) fn protect(data: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into().map_err(|_| "凭据过长")?,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // DPAPI owns the output buffer and requires LocalFree. UI is disabled on the worker thread.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err("Windows 无法保护或读取此用户的数据".into());
        }
        if out.pbData.is_null() || out.cbData == 0 {
            LocalFree(out.pbData.cast());
            return Err("Windows 数据为空".into());
        }
        let bytes = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let copy = bytes.to_vec();
        use zeroize::Zeroize;
        bytes.zeroize();
        LocalFree(out.pbData.cast());
        Ok(copy)
    }
}

#[cfg(not(any(windows, target_os = "android")))]
pub(crate) fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("当前系统尚未提供凭据存储".into())
}

#[cfg(target_os = "android")]
pub(crate) fn protect(data: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use jni::{
        objects::{JByteArray, JClass, JObject, JValue},
        JavaVM,
    };
    const ERROR: &str = "Android 无法保护或读取此设备的数据";
    let context = ndk_context::android_context();
    // Tao holds the Application global reference and VM for the process lifetime.
    let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }.map_err(|_| ERROR)?;
    let mut env = vm.attach_current_thread().map_err(|_| ERROR)?;
    let app = unsafe { JObject::from_raw(context.context().cast()) };
    let result = env.with_local_frame(12, |env| -> jni::errors::Result<Vec<u8>> {
        // A Rust worker thread has no application class loader by default.
        let loader = env
            .call_method(&app, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
            .l()?;
        let name = env.new_string("com.statelog.desktop.DeviceProtection")?;
        let class = JClass::from(
            env.call_method(
                loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&name)],
            )?
            .l()?,
        );
        let bytes = env.byte_array_from_slice(data)?;
        let output = env
            .call_static_method(
                class,
                "transform",
                "([BZ)[B",
                &[JValue::Object(&bytes), JValue::Bool(encrypt.into())],
            )?
            .l()?;
        env.convert_byte_array(JByteArray::from(output))
    });
    if result.is_err() {
        let _ = env.exception_clear();
    }
    result.map_err(|_| ERROR.into())
}

use base64::{engine::general_purpose::STANDARD, Engine};
use zeroize::Zeroizing;

// Older readers must reject this outer container instead of treating it as
// a legacy archive with an empty record list. The encrypted payload stays v6.
const PREFIX: &str = r#"{"saltlogLocal":1,"version":7,"sealed":""#;
pub(crate) const MAX_IMPORT: usize = 32 * 1024 * 1024;
pub(crate) const TOO_LARGE: &str = "导入文件超过 32 MiB";
const BAD_DATA: &str = "无法读取本机加密存档，请在原设备上导出备份";
const MAX_LOCAL: usize = 128 * 1024 * 1024;

pub(crate) fn sealed(text: &str) -> bool {
    text.starts_with(PREFIX)
}

pub(crate) fn pack(text: &str) -> Result<String, String> {
    if text.len() > MAX_LOCAL {
        return Err("本机存档超过 128 MiB".into());
    }
    let compressed = Zeroizing::new(miniz_oxide::deflate::compress_to_vec_zlib(
        text.as_bytes(),
        2,
    ));
    let blob = protect(&compressed, true)?;
    let encoded_len = base64::encoded_len(blob.len(), true).ok_or("本机存档超过 128 MiB")?;
    let mut output = String::with_capacity(PREFIX.len() + encoded_len + 2);
    output.push_str(PREFIX);
    STANDARD.encode_string(blob, &mut output);
    output.push_str("\"}");
    Ok(output)
}

pub(crate) fn unpack(text: String, limit: usize) -> Result<String, String> {
    if !sealed(&text) {
        return if text.len() <= limit {
            Ok(text)
        } else {
            Err(TOO_LARGE.into())
        };
    }
    decode_sealed(&text, limit)
}

fn decode_sealed(text: &str, limit: usize) -> Result<String, String> {
    let encoded = text[PREFIX.len()..].strip_suffix("\"}").ok_or(BAD_DATA)?;
    let encrypted = STANDARD.decode(encoded).map_err(|_| BAD_DATA)?;
    let compressed = Zeroizing::new(protect(&encrypted, false).map_err(|_| BAD_DATA)?);
    let bytes = miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(&compressed, limit)
        .map_err(|_| BAD_DATA)?;
    String::from_utf8(bytes).map_err(|_| BAD_DATA.into())
}

pub(crate) fn decoded_archive(text: &str) -> Result<Option<String>, String> {
    if sealed(text) {
        return decode_sealed(text, MAX_LOCAL).map(Some);
    }
    Ok(None)
}

pub(crate) fn unpack_local(text: String) -> Result<String, String> {
    unpack(text, MAX_LOCAL)
}
