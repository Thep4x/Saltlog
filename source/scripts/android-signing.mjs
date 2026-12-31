import { X509Certificate } from "node:crypto";

export function checkApkSigning(output, { release = false, expectedFingerprint } = {}) {
  // Read the public certificates rather than the human-readable signer labels.
  // apksigner prints optional source-stamp certificates after all APK signers.
  const [apkSigners] = output.split(/^Source Stamp (?:Signer|certificate)\b/m, 1);
  const certificates = apkSigners.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g);
  if (!certificates?.length) throw new Error("无法从 apksigner 输出读取签名证书");

  if (expectedFingerprint !== undefined) {
    expectedFingerprint = expectedFingerprint.replace(/[:\s]/g, "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expectedFingerprint)) {
      throw new Error("SALTLOG_RELEASE_CERT_SHA256 必须是有效的 SHA-256 证书指纹");
    }
  }
  const fingerprints = new Set();
  for (const pem of certificates) {
    const certificate = new X509Certificate(pem);
    const fingerprint = certificate.fingerprint256.replaceAll(":", "").toLowerCase();
    if (release && /^CN=Android Debug$/im.test(certificate.subject)) {
      throw new Error("正式包不得使用 Android Debug 证书签名");
    }
    if (expectedFingerprint !== undefined && fingerprint !== expectedFingerprint) {
      throw new Error(`正式包签名 SHA-256 不匹配：期望 ${expectedFingerprint}，实际 ${fingerprint}`);
    }
    fingerprints.add(fingerprint);
  }
  return [...fingerprints];
}
