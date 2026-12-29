// Certificado A1: abre o .pfx guardado e assina o XML da NFS-e (XMLDSig).
import forge from "npm:node-forge@1.3.1";

const NFSE_NS = "http://www.sped.fazenda.gov.br/nfse";
const DSIG_NS = "http://www.w3.org/2000/09/xmldsig#";
const EXC_C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";

export type A1 = {
  /** Titular primeiro, depois a cadeia (para a conexão com o portal) */
  certChainPem: string;
  keyPem: string;
  /** Certificado do titular em base64 (vai dentro da assinatura) */
  certBase64: string;
  keyPkcs8: Uint8Array;
  document: string;
  validUntil: Date;
};

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const fromBinary = (text: string) => Uint8Array.from(text, char => char.charCodeAt(0));

export function openA1(pfxBase64: string, password: string): A1 {
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.decode64(pfxBase64)), false, password);
  const bags = (type: string) => p12.getBags({ bagType: type })[type] ?? [];

  const key = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)]
    .map(bag => bag.key)
    .find(Boolean) as forge.pki.rsa.PrivateKey | undefined;
  const certs = bags(forge.pki.oids.certBag)
    .map(bag => bag.cert)
    .filter((cert): cert is forge.pki.Certificate => Boolean(cert));

  // O certificado do titular é o que faz par com a chave privada
  const holder = key && certs.find(cert => (cert.publicKey as forge.pki.rsa.PublicKey).n.equals(key.n));

  if (!key || !holder) {
    throw new Error("O certificado guardado não tem a chave privada do titular.");
  }

  const subject = String(holder.subject.getField("CN")?.value ?? "");
  const pkcs8 = forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(key));

  return {
    certChainPem: [holder, ...certs.filter(cert => cert !== holder)].map(cert => forge.pki.certificateToPem(cert)).join(""),
    keyPem: forge.pki.privateKeyInfoToPem(pkcs8),
    certBase64: forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(holder)).getBytes()),
    keyPkcs8: fromBinary(forge.asn1.toDer(pkcs8).getBytes()),
    document: (subject.split(":").pop() ?? "").replace(/\D/g, ""),
    validUntil: holder.validity.notAfter
  };
}

/**
 * Assina a DPS: RSA-SHA256 sobre o <infDPS>, com a assinatura logo depois dele.
 * O XML vem do nosso próprio gerador, já na forma canônica (sem espaços,
 * comentários, prefixos nem elementos vazios). Por isso a forma canônica do
 * <infDPS> é ele mesmo com o namespace que herdaria do <DPS>.
 */
export async function signDps(xml: string, a1: Pick<A1, "keyPkcs8" | "certBase64">): Promise<string> {
  const match = /<infDPS Id="(DPS\d{42})">[\s\S]*<\/infDPS>/.exec(xml);

  if (!match || xml.includes("<Signature") || /\r|<!--|\/>/.test(xml)) {
    throw new Error("XML da DPS fora do formato esperado para assinar.");
  }

  const encoder = new TextEncoder();
  const canonical = match[0].replace("<infDPS ", `<infDPS xmlns="${NFSE_NS}" `);
  const digest = toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(canonical))));

  const signedInfo = (ns: string) =>
    `<SignedInfo${ns}>`
    + `<CanonicalizationMethod Algorithm="${EXC_C14N}"></CanonicalizationMethod>`
    + `<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod>`
    + `<Reference URI="#${match[1]}"><Transforms>`
    + `<Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform>`
    + `<Transform Algorithm="${EXC_C14N}"></Transform>`
    + `</Transforms><DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></DigestMethod>`
    + `<DigestValue>${digest}</DigestValue></Reference></SignedInfo>`;

  const key = await crypto.subtle.importKey(
    "pkcs8", a1.keyPkcs8, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(signedInfo(` xmlns="${DSIG_NS}"`)));

  return xml.replace("</infDPS></DPS>", () =>
    `</infDPS><Signature xmlns="${DSIG_NS}">${signedInfo("")}`
    + `<SignatureValue>${toBase64(new Uint8Array(signature))}</SignatureValue>`
    + `<KeyInfo><X509Data><X509Certificate>${a1.certBase64}</X509Certificate></X509Data></KeyInfo></Signature></DPS>`
  );
}

/** Certificado descartável, só para testar se a conexão com certificado funciona no servidor */
export async function throwawayA1(): Promise<Pick<A1, "certChainPem" | "keyPem">> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const keyPem = `-----BEGIN PRIVATE KEY-----\n${toBase64(der).replace(/(.{64})/g, "$1\n").trimEnd()}\n-----END PRIVATE KEY-----\n`;
  const key = forge.pki.privateKeyFromPem(keyPem);
  const cert = forge.pki.createCertificate();

  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 3_600_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  const name = [{ name: "commonName", value: "Teste de conexao" }];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.sign(key, forge.md.sha256.create());

  return { certChainPem: forge.pki.certificateToPem(cert), keyPem };
}
