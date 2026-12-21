import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { crearVapid, enviar, permitido, un64, type Vapid } from "./push.ts";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const WEB = "https://ozz-v.github.io", CONTACTO = "https://ozz-v.github.io/cuaderno-profe/";
const H = { "Access-Control-Allow-Origin": WEB, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST", Vary: "Origin", "Content-Type": "application/json", "Cache-Control": "no-store" };
const R = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: H });
class Mal extends Error {}
const ok = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };
const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
type Quien = { rol: "profe" | "alumno"; profe: { id: string; nombre: string }; alumno?: { id: string; nombre: string } };

async function quien(t: unknown): Promise<Quien | null> {
  if (typeof t !== "string" || !/^[0-9a-f]{40,64}$/.test(t)) return null;
  const p = ok(await db.from("profes").select("id,nombre").eq("token_hash", await sha(t)).maybeSingle());
  if (p) return { rol: "profe", profe: p };
  const a = ok(await db.from("alumnos").select("id,nombre,apellido,profes(id,nombre)").eq("token", t).maybeSingle()) as any;
  return a ? { rol: "alumno", profe: a.profes, alumno: { id: a.id, nombre: `${a.nombre} ${a.apellido}`.trim() } } : null;
}
let vapid: Vapid | null = null;
async function claves() {
  if (vapid) return vapid;
  const lee = async () => ok(await db.from("config").select("valor").eq("clave", "vapid").maybeSingle())?.valor as Vapid | undefined;
  let v = await lee();
  if (!v) { await db.from("config").upsert({ clave: "vapid", valor: await crearVapid() }, { onConflict: "clave", ignoreDuplicates: true }); v = await lee(); }
  return vapid = v!;
}
async function avisar(profe: string, alumno: string | null, titulo: string, texto: string, extra: Record<string, unknown> = {}) {
  let q = db.from("avisos").select("endpoint,p256dh,auth").eq("profe_id", profe);
  q = alumno ? q.eq("alumno_id", alumno) : q.is("alumno_id", null);
  const s = ok(await q.limit(10)) ?? [], v = await claves();
  const e = await Promise.all(s.map(async (x) => { try { const c = await enviar(x, { titulo, texto, ...extra }, v, CONTACTO); if (c === 404 || c === 410) await db.from("avisos").delete().eq("endpoint", x.endpoint); return c; } catch (m) { console.log("aviso falló", String(m)); return 0; } }));
  return e.filter((c) => c >= 200 && c < 300).length;
}
const fecha = (d: string) => new Date(d).toLocaleString("es-PY", { timeZone: "America/Asuncion", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false });
async function mensaje(q: Quien, alumno: string, texto: string, extra = {}) {
  const n = ok(await db.from("mensajes").select("id").eq("alumno_id", alumno).eq("de", q.rol).gt("creado", new Date(Date.now() - 60000).toISOString()).limit(20));
  if (n!.length >= 20) throw new Mal("Vas muy rápido. Esperá un minuto.");
  ok(await db.from("mensajes").insert({ profe_id: q.profe.id, alumno_id: alumno, de: q.rol, texto }));
  return await avisar(q.profe.id, q.rol === "profe" ? alumno : null, q.rol === "profe" ? q.profe.nombre : q.alumno!.nombre, texto, extra);
}
const txt = (x: unknown, n: number, m: string) => { const t = typeof x === "string" ? x.trim() : ""; if (!t || t.length > n) throw new Mal(m); return t; };
const una = (x: unknown, l: string[]) => typeof x === "string" && l.includes(x) ? x : "";
const corto = (x: unknown, n: number) => typeof x === "string" ? x.trim().slice(0, n) : "";
// Teléfono en formato internacional: 0981 123 456 pasa a 595981123456.
function tel(x: unknown) {
  let d = corto(x, 40).replace(/\D/g, ""); if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2); else if (d[0] === "0") d = "595" + d.slice(1); else if (d.length === 9 && d[0] === "9") d = "595" + d;
  if (d.length < 11 || d.length > 15) throw new Mal("Ese número de WhatsApp parece incompleto.");
  return d;
}
function datos(b: any) {
  const correo = corto(b.correo, 120); if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new Mal("Ese correo no parece válido.");
  return { nombre: txt(b.nombre, 60, "Escribí el nombre."), apellido: corto(b.apellido, 60), telefono: tel(b.telefono), correo, genero: una(b.genero, ["Mujer", "Varón", "Otro"]), nivel: una(b.nivel, ["Inicial", "Intermedio", "Avanzado", "Competición"]), nota: corto(b.nota, 500) };
}
const UU = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
async function mio(q: Quien, id: unknown) {
  if (typeof id !== "string" || !UU.test(id)) throw new Mal("Alumno no encontrado.");
  const a = ok(await db.from("alumnos").select("id,nombre").eq("id", id).eq("profe_id", q.profe.id).maybeSingle());
  if (!a) throw new Mal("Alumno no encontrado.");
  return a;
}

// ---- Clases: respuesta del alumno, decisión del profe y recordatorios ----
const CLASE = "id,profe_id,alumno_id,inicio,estado,decision,clave_alumno,clave_profe,profes(id,nombre),alumnos(id,nombre,apellido)";
const nom = (c: any) => `${c.alumnos.nombre} ${c.alumnos.apellido}`.trim();
const boton = (action: string, title: string) => ({ action, title });
// Los botones viajan dentro del aviso cifrado, con una clave que solo sirve para esa clase.
const paraAlumno = (c: any) => ({ tag: "clase-" + c.id, k: c.clave_alumno, botones: [boton("va", "Voy"), boton("no_puede", "No puedo ir")] });
const paraProfe = (c: any, estado = c.estado) => ({ tag: "clase-" + c.id, k: c.clave_profe, botones: estado === "no_puede" ? [boton("confirmar", "Aprobar falta")] : [boton("confirmar", "Confirmar"), boton("suspender", "Suspender")] });
function vigente(c: any) {
  if (!c) throw new Mal("Esa clase ya no existe.");
  if (+new Date(c.inicio) < Date.now() - 2 * 36e5) throw new Mal("Esa clase ya pasó.");
  if (c.decision === "suspendida") throw new Mal("Esa clase está suspendida.");
}
async function respondeAlumno(c: any, r: unknown) {
  vigente(c);
  const t = ({ va: "Voy a la clase del ", tarde: "Llego tarde a la clase del ", no_puede: "No puedo ir a la clase del " } as Record<string, string>)[r as string];
  if (!t) throw new Mal("Respuesta inválida.");
  ok(await db.from("clases").update({ estado: r, ...(r === "no_puede" || c.estado === "no_puede" ? { decision: "pendiente" } : {}) }).eq("id", c.id));
  return await mensaje({ rol: "alumno", profe: c.profes, alumno: { id: c.alumno_id, nombre: nom(c) } }, c.alumno_id, t + fecha(c.inicio) + ".", paraProfe(c, r as string));
}
async function decideProfe(c: any, r: unknown) {
  vigente(c);
  if (r !== "confirmar" && r !== "suspender") throw new Mal("Respuesta inválida.");
  const t = r === "suspender" ? `Suspendo la clase del ${fecha(c.inicio)}. Coordinamos otro horario.` : c.estado === "no_puede" ? `Falta aprobada para el ${fecha(c.inicio)}. Coordinamos otro horario.` : `Clase confirmada: ${fecha(c.inicio)}. Te espero.`;
  ok(await db.from("clases").update({ decision: r === "suspender" ? "suspendida" : "confirmada" }).eq("id", c.id));
  return await mensaje({ rol: "profe", profe: c.profes }, c.alumno_id, t, { tag: "clase-" + c.id });
}
const falta = (d: string) => { const m = Math.max(1, Math.round((+new Date(d) - Date.now()) / 6e4)); return m < 60 ? `en ${m} minutos` : m < 90 ? "en una hora" : `en ${Math.round(m / 60)} horas`; };
const hora = (d: string) => new Date(d).toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false });
const recordarAlumno = (c: any) => avisar(c.profe_id, c.alumno_id, `Tenés pádel ${falta(c.inicio)}`, `${hora(c.inicio)}, con ${c.profes.nombre}. ¿Vas a venir?`, paraAlumno(c));
const recordarProfe = (c: any) => avisar(c.profe_id, null, `Clase ${falta(c.inicio)}: ${nom(c)}`, `${hora(c.inicio)}. ${({ pendiente: "Todavía no respondió.", va: "Dijo que va.", tarde: "Avisó que llega tarde." } as any)[c.estado] ?? ""}`, paraProfe(c));
async function reloj() {
  const ahora = new Date().toISOString(), en = (h: number) => new Date(Date.now() + h * 36e5).toISOString();
  // Se marca antes de enviar: si dos vueltas coinciden, el aviso sale una sola vez.
  const A = ok(await db.from("clases").update({ aviso_2h: ahora }).is("aviso_2h", null).gt("inicio", ahora).lte("inicio", en(2)).neq("decision", "suspendida").neq("estado", "no_puede").select(CLASE)) as any[];
  const B = ok(await db.from("clases").update({ aviso_1h: ahora }).is("aviso_1h", null).gt("inicio", ahora).lte("inicio", en(1)).eq("estado", "pendiente").eq("decision", "pendiente").lt("aviso_2h", en(-1 / 3)).select(CLASE)) as any[];
  await Promise.all([...A.flatMap((c) => [recordarAlumno(c), recordarProfe(c)]), ...B.map(recordarAlumno)]);
  return { dos: A.length, una: B.length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: H });
  if (req.method !== "POST") return R({ error: "No permitido" }, 405);
  try {
    const crudo = await req.text(); if (crudo.length > 6000) throw new Mal("Mensaje demasiado largo.");
    let b: any; try { b = JSON.parse(crudo); } catch { throw new Mal("Pedido inválido."); }
    if (b?.a === "reloj") {
      const c = ok(await db.from("config").select("valor").eq("clave", "reloj").maybeSingle())?.valor;
      if (!c || typeof b.k !== "string" || await sha(b.k) !== await sha(c as string)) return R({ error: "No permitido" }, 403);
      return R(await reloj());
    }
    if (b?.a === "accion") { // botón tocado en la notificación, sin abrir la app
      if (typeof b.k !== "string" || !/^[0-9a-f]{40}$/.test(b.k)) throw new Mal("Aviso vencido.");
      const a = ok(await db.from("clases").select(CLASE).eq("clave_alumno", b.k).maybeSingle()) as any;
      if (a) return R({ avisos: await respondeAlumno(a, b.r), para: a.profes.nombre });
      const p = ok(await db.from("clases").select(CLASE).eq("clave_profe", b.k).maybeSingle()) as any;
      return R({ avisos: await decideProfe(p, b.r), para: nom(p) });
    }
    const q = await quien(b?.t); if (!q) return R({ error: "Este link no es válido." }, 401);
    const P = q.rol === "profe", A = q.alumno?.id;
    switch (b.a) {
      case "estado": {
        const desde = new Date(Date.now() - 2 * 36e5).toISOString();
        let c = db.from("clases").select("id,alumno_id,inicio,estado,decision").eq("profe_id", q.profe.id).gt("inicio", desde).order("inicio").limit(100);
        let m = db.from("mensajes").select("id,alumno_id,de,texto,leido,creado").eq("profe_id", q.profe.id).order("id", { ascending: false }).limit(300);
        if (!P) { c = c.eq("alumno_id", A!); m = m.eq("alumno_id", A!).limit(100); }
        const [C, M, L] = await Promise.all([c, m, P ? db.from("alumnos").select("id,nombre,apellido,telefono,correo,genero,nivel,nota,token").eq("profe_id", q.profe.id).order("nombre") : Promise.resolve({ data: [], error: null })]);
        return R({ rol: q.rol, profe: q.profe.nombre, alumno: q.alumno?.nombre, clave: (await claves()).publica, clases: ok(C), mensajes: ok(M as any), alumnos: ok(L as any) });
      }
      case "mensaje": { const a = P ? (await mio(q, b.alumno)).id : A!; return R({ avisos: await mensaje(q, a, txt(b.texto, 500, "Escribí un mensaje de hasta 500 letras.")) }); }
      case "leido": { const a = P ? (await mio(q, b.alumno)).id : A!; ok(await db.from("mensajes").update({ leido: true }).eq("alumno_id", a).eq("de", P ? "alumno" : "profe").eq("leido", false)); return R({}); }
      case "suscribir": {
        const s = b.sub ?? {}, k = s.keys ?? {};
        try { if (!permitido(s.endpoint) || un64(k.p256dh).length !== 65 || un64(k.auth).length !== 16) throw 0; } catch { throw new Mal("Este navegador no permite avisos."); }
        ok(await db.from("avisos").upsert({ endpoint: s.endpoint, p256dh: k.p256dh, auth: k.auth, profe_id: q.profe.id, alumno_id: A ?? null })); return R({});
      }
      case "probar": return R({ avisos: await avisar(q.profe.id, A ?? null, "Funciona", "Así te van a llegar los avisos de Cuaderno del profe.") });
      case "responder": case "decidir": case "recordar": {
        if (P !== (b.a !== "responder")) break; if (!UU.test(b.clase ?? "")) throw new Mal("Esa clase ya no existe.");
        const c = ok(await db.from("clases").select(CLASE).eq("id", b.clase).eq("profe_id", q.profe.id).maybeSingle()) as any; if (!P && c?.alumno_id !== A) throw new Mal("Esa clase ya no existe.");
        if (b.a === "recordar") { vigente(c); return R({ avisos: await recordarAlumno(c) }); }
        return R({ avisos: P ? await decideProfe(c, b.r) : await respondeAlumno(c, b.r) });
      }
      case "alumno": { if (!P) break; const n = ok(await db.from("alumnos").select("id").eq("profe_id", q.profe.id)); if (n!.length >= 60) throw new Mal("Llegaste al máximo de alumnos de la prueba."); return R(ok(await db.from("alumnos").insert({ profe_id: q.profe.id, ...datos(b) }).select("id").single())); }
      case "editar": { if (!P) break; const a = await mio(q, b.alumno); ok(await db.from("alumnos").update(datos(b)).eq("id", a.id)); return R({}); }
      case "borrar": { if (!P) break; const a = await mio(q, b.alumno); ok(await db.from("alumnos").delete().eq("id", a.id)); return R({}); }
      case "clase": { if (!P) break; const a = await mio(q, b.alumno), d = new Date(b.inicio); if (isNaN(+d) || +d < Date.now() || +d > Date.now() + 366 * 864e5) throw new Mal("Elegí una fecha futura."); const n = ok(await db.from("clases").insert({ profe_id: q.profe.id, alumno_id: a.id, inicio: d.toISOString() }).select(CLASE).single()) as any; return R({ avisos: await avisar(q.profe.id, a.id, "Nueva clase con " + q.profe.nombre, fecha(d.toISOString()), paraAlumno(n)) }); }
    }
    return R({ error: "No permitido" }, 403);
  } catch (e) { if (e instanceof Mal) return R({ error: e.message }, 400); console.log("error", String(e)); return R({ error: "Algo falló. Probá de nuevo." }, 500); }
});
