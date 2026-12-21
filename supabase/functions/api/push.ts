// Web Push sin librerías: cifrado aes128gcm (RFC 8291) y firma VAPID (RFC 8292).
const te = new TextEncoder();
export const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const un64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const cat = (...a: Uint8Array[]) => { const r = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { r.set(x, i); i += x.length; } return r; };
const hkdf = async (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
export type Sub = { endpoint: string; p256dh: string; auth: string };
export type Vapid = { publica: string; privada: JsonWebKey };

export async function crearVapid(): Promise<Vapid> {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  return { publica: b64(await crypto.subtle.exportKey("raw", k.publicKey)), privada: await crypto.subtle.exportKey("jwk", k.privateKey) };
}
export async function cifrar(s: Sub, texto: string) {
  const ua = un64(s.p256dh), auth = un64(s.auth), salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const as = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey));
  const pub = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const sec = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, k.privateKey, 256));
  const ikm = await hkdf(auth, sec, cat(te.encode("WebPush: info\0"), ua, as), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16), iv = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]), cat(te.encode(texto), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), as, c);
}
export async function firma(endpoint: string, v: Vapid, contacto: string) {
  const j = (o: unknown) => b64(te.encode(JSON.stringify(o)));
  const h = j({ typ: "JWT", alg: "ES256" }) + "." + j({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: contacto });
  const k = await crypto.subtle.importKey("jwk", v.privada, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return `vapid t=${h}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, te.encode(h)))}, k=${v.publica}`;
}
// Solo los servicios de avisos de los navegadores: evita que alguien use la función para llamar a otros sitios.
export const permitido = (e: string) => { try { const u = new URL(e); return u.protocol === "https:" && !u.port && (["fcm.googleapis.com", "jmt17.google.com", "web.push.apple.com", "updates.push.services.mozilla.com"].includes(u.hostname) || /\.(push\.apple\.com|notify\.windows\.com|push\.services\.mozilla\.com)$/.test(u.hostname)); } catch { return false; } };
export async function enviar(s: Sub, datos: unknown, v: Vapid, contacto: string) {
  const r = await fetch(s.endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high", Authorization: await firma(s.endpoint, v, contacto) }, body: await cifrar(s, JSON.stringify(datos)) });
  if (!r.ok) console.log("aviso rechazado", r.status, new URL(s.endpoint).hostname, (await r.text()).slice(0, 200));
  return r.status;
}
