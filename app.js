const PERMISOS = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.file",
];
const API = "https://www.googleapis.com/drive/v3/files";
const API_SUBIDA = "https://www.googleapis.com/upload/drive/v3/files";
const TIPO_CARPETA = "application/vnd.google-apps.folder";
const NOMBRE_CARPETA = "Azahar";
const CARPETA_PROPIA = { name: "Azahar app", mimeType: TIPO_CARPETA, appProperties: { azahar: "propia" } };
const ARCHIVO_GUSTOS = "azahar-me-gusta.json";
const BASE = new URL("./", location.href);
const MUSICA = "azahar-musica";
const PORTADAS = "azahar-portadas";
const DATOS = "azahar-datos";

const $ = (id) => document.getElementById(id);
const audio = $("audio");

let config = {};
let clientId = "";
let token = null;
let caducaEn = 0;
let relojToken;
let clienteGoogle;
let carpeta = "";
let carpetas = [];
let sincronizando = null;

let canciones = [];
let recientes = [];
let pendientes = {};
let etiquetas = {};
let turnoGustos = Promise.resolve();
const descargadas = new Set();
const progresos = new Map();
const colaDescargas = new Map();
const urlsPortada = new Map();
let turnoDescargas = Promise.resolve();

let archivosPorSubir = [];
let subiendo = false;

let origen = [];
let cola = [];
let actual = null;
let turno = 0;
let cargando = false;
let cancelar = null;
let urlAudio = "";
let arrastrando = false;

class Fallo extends Error {}

const cancion = (id) => canciones.find((c) => c.id === id);
const direccion = (tipo, id) => new URL(`${tipo}/${encodeURIComponent(id)}`, BASE).href;
const hayToken = () => Boolean(token) && Date.now() < caducaEn;
const plural = (n) => `${n} ${n === 1 ? "canción" : "canciones"}`;
const megas = (bytes) => `${(bytes / 1048576).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`;
const normaliza = (texto) => texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function reloj(segundos) {
  if (!Number.isFinite(segundos)) return "0:00";
  const s = Math.floor(segundos);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

let relojAviso;
function aviso(texto) {
  $("aviso").textContent = texto;
  $("aviso").hidden = false;
  clearTimeout(relojAviso);
  relojAviso = setTimeout(() => ($("aviso").hidden = true), 5000);
}

function muestraFallo(error) {
  if (error.name === "AbortError") return;
  if (!(error instanceof Fallo)) console.error(error);
  aviso(error instanceof Fallo ? error.message : "Algo ha fallado. Prueba otra vez.");
}

// almacén
async function leer(nombre, defecto) {
  const respuesta = await (await caches.open(DATOS)).match(direccion("datos", nombre));
  return respuesta ? respuesta.json() : defecto;
}

async function guardar(nombre, valor) {
  await (await caches.open(DATOS)).put(direccion("datos", nombre), Response.json(valor));
}

const preferencias = JSON.parse(localStorage.getItem("azahar-ajustes") || "{}");
function prefiere(clave, valor) {
  preferencias[clave] = valor;
  localStorage.setItem("azahar-ajustes", JSON.stringify(preferencias));
}

// conexión
function cargaGuion(src) {
  return new Promise((bien, mal) => {
    const guion = document.createElement("script");
    guion.src = src;
    guion.onload = bien;
    guion.onerror = mal;
    document.head.append(guion);
  });
}

async function cargaConfig() {
  await cargaGuion(`config.js?t=${Date.now()}`).catch(() => {});
  config = window.AZAHAR || {};
  const id = config.GOOGLE_CLIENT_ID?.trim() || "";
  clientId = id.endsWith(".apps.googleusercontent.com") ? id : "";
}

function cargaGoogle() {
  if (window.google?.accounts || !navigator.onLine) return;
  cargaGuion("https://accounts.google.com/gsi/client").catch(() => {});
}

function guardaToken(valor, segundos) {
  token = valor;
  caducaEn = Date.now() + (segundos - 60) * 1000;
  sessionStorage.setItem("azahar-token", JSON.stringify({ token, caducaEn }));
  programaCaducidad();
}

function programaCaducidad() {
  clearTimeout(relojToken);
  relojToken = setTimeout(caduca, Math.max(0, caducaEn - Date.now()));
}

function caduca() {
  token = null;
  sessionStorage.removeItem("azahar-token");
  pintaConexion();
}

async function alConectar(respuesta) {
  if (respuesta.error) return aviso("Google no ha dado permiso. Prueba otra vez.");
  const dados = (respuesta.scope || "").split(" ");
  if (!PERMISOS.every((p) => dados.includes(p))) {
    return aviso("Faltan permisos de Drive. Conecta otra vez y marca todas las casillas.");
  }
  guardaToken(respuesta.access_token, Number(respuesta.expires_in));
  prefiere("conectada", true);
  pintaConexion();
  await cuenta();
  await sincroniza();
  subePendientes();
}

function conecta() {
  if (!clientId) return aviso("Falta poner tu GOOGLE_CLIENT_ID en config.js.");
  if (!navigator.onLine) return aviso("Necesitas internet para conectar.");
  const iosInstalada = navigator.standalone === true;
  if (iosInstalada || !window.google?.accounts) return conectaEnLaMismaPagina();
  clienteGoogle ||= google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: PERMISOS.join(" "),
    callback: (r) => alConectar(r).catch(muestraFallo),
    error_callback: (e) =>
      aviso(
        e.type === "popup_failed_to_open"
          ? "El navegador ha bloqueado la ventana de Google. Permite las ventanas emergentes."
          : "No se ha completado la conexión con Google."
      ),
  });
  clienteGoogle.requestAccessToken({ prompt: "", login_hint: preferencias.cuenta || "" });
}

function conectaEnLaMismaPagina() {
  const estado = crypto.randomUUID();
  localStorage.setItem("azahar-estado", estado);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: BASE.href,
    response_type: "token",
    scope: PERMISOS.join(" "),
    state: estado,
    ...(preferencias.cuenta && { login_hint: preferencias.cuenta }),
  });
  location.href = url;
}

function recogeRespuesta() {
  const datos = new URLSearchParams(location.hash.slice(1));
  if (!datos.has("state")) return null;
  const valida = datos.get("state") === localStorage.getItem("azahar-estado");
  localStorage.removeItem("azahar-estado");
  location.replace("#inicio");
  return valida ? Object.fromEntries(datos) : null;
}

async function cuenta() {
  try {
    const r = await drive("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)");
    prefiere("cuenta", (await r.json()).user.emailAddress);
    pintaConexion();
  } catch (error) {
    if (!(error instanceof Fallo)) throw error;
  }
}

// drive
async function drive(url, opciones = {}) {
  if (!hayToken()) {
    caduca();
    throw new Fallo("Reconecta Drive para continuar.");
  }
  let respuesta;
  try {
    respuesta = await fetch(url, {
      ...opciones,
      headers: { ...opciones.headers, Authorization: `Bearer ${token}` },
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Fallo("No hay conexión con Google Drive.");
  }
  if (respuesta.ok) return respuesta;
  const texto = await respuesta.text();
  const fallo = falloDeDrive(respuesta.status, texto);
  fallo.sinPermiso = respuesta.status === 404 || /appNotAuthorized|not granted the app|insufficient/.test(texto);
  throw fallo;
}

function falloDeDrive(estado, texto) {
  if (estado === 401) {
    caduca();
    return new Fallo("La conexión ha caducado. Reconecta Drive.");
  }
  if (texto.includes("accessNotConfigured") || texto.includes("SERVICE_DISABLED")) {
    return new Fallo("Activa la API de Google Drive en Google Cloud.");
  }
  if (texto.includes("appNotAuthorizedToFile") || texto.includes("not granted the app")) {
    return new Fallo("La app no ha creado ese archivo o carpeta. Cámbialo desde Google Drive.");
  }
  if (texto.includes("storageQuotaExceeded")) return new Fallo("Tu Google Drive está lleno.");
  if (texto.includes("insufficient")) return new Fallo("Falta el permiso de Drive. Conecta otra vez.");
  if (estado === 404) return new Fallo("Ese archivo ya no está en Drive.");
  if (estado === 429 || texto.includes("ateLimitExceeded")) return new Fallo("Google pide esperar un momento.");
  return new Fallo(`Google Drive ha fallado (error ${estado}).`);
}

const json = (metodo, cuerpo) => ({
  method: metodo,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(cuerpo),
});

async function buscaCarpeta() {
  if (config.GDRIVE_FOLDER_ID?.trim()) return config.GDRIVE_FOLDER_ID.trim();
  const q = `name = '${NOMBRE_CARPETA}' and mimeType = '${TIPO_CARPETA}' and trashed = false`;
  const parametros = new URLSearchParams({ q, orderBy: "createdTime", fields: "files(id)" });
  const { files } = await (await drive(`${API}?${parametros}`)).json();
  if (files.length) return files[0].id;
  const nueva = await drive(`${API}?fields=id`, json("POST", { name: NOMBRE_CARPETA, mimeType: TIPO_CARPETA }));
  return (await nueva.json()).id;
}

async function buscaCarpetas() {
  const principal = await buscaCarpeta();
  const q = "appProperties has { key='azahar' and value='propia' } and trashed = false";
  const parametros = new URLSearchParams({ q, orderBy: "createdTime", fields: "files(id)" });
  const { files } = await (await drive(`${API}?${parametros}`)).json();
  carpeta = files[0]?.id || principal;
  carpetas = [...new Set([principal, carpeta])];
}

async function creaCarpetaPropia() {
  const nueva = await drive(`${API}?fields=id`, json("POST", CARPETA_PROPIA));
  carpeta = (await nueva.json()).id;
  carpetas.push(carpeta);
}

async function listaArchivos() {
  const archivos = [];
  const dentro = carpetas.map((id) => `'${id}' in parents`).join(" or ");
  let pagina = "";
  do {
    const parametros = new URLSearchParams({
      q: `(${dentro}) and trashed = false`,
      fields: "nextPageToken,files(id,name,mimeType,size,createdTime,description,appProperties)",
      pageSize: "1000",
      ...(pagina && { pageToken: pagina }),
    });
    const respuesta = await drive(`${API}?${parametros}`).catch((error) => {
      throw error.sinPermiso ? new Fallo("No encuentro tu carpeta. Revisa GDRIVE_FOLDER_ID en config.js.") : error;
    });
    const datos = await respuesta.json();
    archivos.push(...datos.files);
    pagina = datos.nextPageToken;
  } while (pagina);
  return archivos;
}

function aCancion(archivo, portadas, gustos = new Set()) {
  let datos;
  try {
    datos = JSON.parse(archivo.description);
  } catch {
    datos = null;
  }
  const propia = Boolean(datos?.titulo);
  if (!propia) datos = { ...datosDelNombre(archivo.name), ...etiquetas[archivo.id] };
  return {
    id: archivo.id,
    archivo: archivo.name,
    tamano: Number(archivo.size),
    fecha: archivo.createdTime,
    titulo: datos.titulo || archivo.name,
    artista: datos.artista || "",
    album: datos.album || "",
    duracion: datos.duracion || 0,
    portada: portadas.get(archivo.id) || datos.portada || "",
    propia,
    gusta: pendientes[archivo.id] ?? gustos.has(archivo.id),
  };
}

function sincroniza() {
  sincronizando ||= actualizaBiblioteca().finally(() => (sincronizando = null));
  return sincronizando;
}

async function actualizaBiblioteca() {
  $("estado").textContent = "Actualizando…";
  try {
    const anterior = await leer("carpeta", "");
    await buscaCarpetas();
    const archivos = await listaArchivos();
    const gustos = await enviaGustos(archivos).catch((error) => {
      if (!hayToken()) throw error;
      console.warn("Me gusta sin sincronizar", error);
      return new Set(canciones.filter((c) => c.gusta).map((c) => c.id));
    });
    const portadas = new Map(
      archivos.filter((a) => a.appProperties?.portada).map((a) => [a.appProperties.portada, a.id])
    );
    const nuevas = archivos
      .filter((a) => /\.mp3$/i.test(a.name) || a.mimeType === "audio/mpeg")
      .map((a) => aCancion(a, portadas, gustos))
      .sort((a, b) => b.fecha.localeCompare(a.fecha));
    const cambia = JSON.stringify(nuevas) !== JSON.stringify(canciones);
    canciones = nuevas;
    if (anterior === carpetas.join()) await limpiaBorradas();
    await guardar("carpeta", carpetas.join());
    if (cambia) {
      await guardar("biblioteca", canciones);
      pinta();
    }
    prefiere("actualizada", Date.now());
    if ($("ajuste-descargar-gustadas").checked) descargaGustadas();
  } finally {
    pintaConexion();
  }
}

async function limpiaBorradas() {
  const vivas = new Set(canciones.map((c) => c.id));
  const musica = await caches.open(MUSICA);
  for (const id of [...descargadas]) {
    if (vivas.has(id) || id === actual) continue;
    await musica.delete(direccion("musica", id));
    descargadas.delete(id);
  }
}

function enviaGustos(archivos) {
  const tarea = turnoGustos.then(() => mezclaGustos(archivos));
  turnoGustos = tarea.catch(() => {});
  return tarea;
}

async function mezclaGustos(archivos) {
  const archivo = (archivos || (await listaArchivos())).find((a) => a.name === ARCHIVO_GUSTOS);
  const gustos = new Set(archivo ? await (await drive(`${API}/${archivo.id}?alt=media`)).json() : []);
  const cambios = { ...pendientes };
  if (!Object.keys(cambios).length) return gustos;
  for (const [id, gusta] of Object.entries(cambios)) gusta ? gustos.add(id) : gustos.delete(id);
  const blob = new Blob([JSON.stringify([...gustos])], { type: "application/json" });
  if (archivo) {
    await drive(`${API_SUBIDA}/${archivo.id}?uploadType=media&fields=id`, {
      method: "PATCH",
      headers: { "Content-Type": blob.type },
      body: blob,
    });
  } else await subeArchivo(blob, { name: ARCHIVO_GUSTOS, mimeType: blob.type });
  for (const id of Object.keys(cambios)) if (pendientes[id] === cambios[id]) delete pendientes[id];
  await guardar("pendientes", pendientes);
  return gustos;
}

async function cambiaGusto(id) {
  const c = cancion(id);
  if (!c) return;
  c.gusta = !c.gusta;
  pendientes[id] = c.gusta;
  pintaCancion(id);
  pintaGustadas();
  pintaActual();
  await guardar("pendientes", pendientes);
  await guardar("biblioteca", canciones);
  if (c.gusta && $("ajuste-descargar-gustadas").checked && hayToken()) descarga(id);
  if (hayToken() && navigator.onLine && carpeta) await enviaGustos();
}

async function borraCancion(id) {
  const c = cancion(id);
  if (!c || !confirm(`¿Borrar «${c.titulo}»? Irá a la papelera de tu Drive.`)) return;
  await drive(`${API}/${id}?fields=id`, json("PATCH", { trashed: true }));
  if (c.portada && c.propia) await drive(`${API}/${c.portada}?fields=id`, json("PATCH", { trashed: true })).catch(() => {});
  paraTodo();
  canciones = canciones.filter((x) => x.id !== id);
  await limpiaBorradas();
  await guardar("biblioteca", canciones);
  pinta();
  location.hash = "#biblioteca";
  aviso("Canción borrada.");
}

// descargas
async function baja(id, alAvanzar, signal) {
  const total = cancion(id).tamano;
  const respuesta = await drive(`${API}/${id}?alt=media`, { signal });
  const lector = respuesta.body.getReader();
  const trozos = [];
  let recibido = 0;
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      trozos.push(value);
      recibido += value.length;
      alAvanzar(Math.min(99, Math.floor((recibido / total) * 100)));
    }
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Fallo("Se ha cortado la descarga.");
  }
  if (recibido !== total) throw new Fallo("La descarga ha llegado incompleta.");
  const blob = new Blob(trozos, { type: "audio/mpeg" });
  completa(id, blob).catch(console.warn);
  return blob;
}

async function completa(id, blob) {
  const c = cancion(id);
  if (!c || c.propia || etiquetas[id]) return;
  const { imagen, ...datos } = await leeId3(blob).catch(() => ({}));
  datos.duracion = await duracionDe(blob);
  if (imagen) {
    const portada = await reduce(imagen, 500, true).catch(() => null);
    if (portada) {
      datos.portada = `local-${id}`;
      await (await caches.open(PORTADAS)).put(direccion("portadas", datos.portada), new Response(portada));
    }
  }
  etiquetas[id] = Object.fromEntries(Object.entries(datos).filter(([, valor]) => valor));
  Object.assign(c, etiquetas[id]);
  await guardar("etiquetas", etiquetas);
  await guardar("biblioteca", canciones);
  pintaCancion(id);
  if (id === actual) pintaActual();
  cargaPortadas();
}

async function guardaMusica(id, blob) {
  try {
    await (await caches.open(MUSICA)).put(
      direccion("musica", id),
      new Response(blob, { headers: { "Content-Type": "audio/mpeg", "Content-Length": blob.size } })
    );
  } catch {
    throw new Fallo("No queda espacio en este dispositivo.");
  }
  descargadas.add(id);
  navigator.storage?.persist?.();
}

function descarga(id) {
  if (descargadas.has(id) || colaDescargas.has(id)) return;
  progresos.set(id, "En cola…");
  pintaCancion(id);
  const tarea = turnoDescargas.then(async () => {
    try {
      if (!cancion(id)) return;
      const blob = await baja(id, (n) => {
        progresos.set(id, `Descargando ${n} %`);
        pintaCancion(id);
      });
      await guardaMusica(id, blob);
    } catch (error) {
      muestraFallo(error);
    } finally {
      progresos.delete(id);
      colaDescargas.delete(id);
      pintaCancion(id);
      pintaEspacio();
      if ($("filtro-descargadas").checked) pintaBiblioteca();
    }
  });
  colaDescargas.set(id, tarea);
  turnoDescargas = tarea;
}

function descargaGustadas() {
  if (hayToken()) canciones.filter((c) => c.gusta).forEach((c) => descarga(c.id));
}

async function quitaDescarga(id) {
  if (!confirm("¿Quitar la copia de este dispositivo? Seguirá en tu Drive.")) return;
  await (await caches.open(MUSICA)).delete(direccion("musica", id));
  descargadas.delete(id);
  pintaCancion(id);
  pintaEspacio();
  if ($("filtro-descargadas").checked) pintaBiblioteca();
}

async function borraDescargas() {
  if (!descargadas.size) return aviso("No hay descargas que borrar.");
  if (!confirm("¿Borrar todas las descargas de este dispositivo? Seguirán en tu Drive.")) return;
  await caches.delete(MUSICA);
  descargadas.clear();
  pinta();
}

// etiquetas del mp3
function datosDelNombre(nombre) {
  const limpio = nombre.replace(/\.mp3$/i, "").replace(/_/g, " ").replace(/^\d{1,3}\s*[-.]\s*/, "").trim();
  const [artista, ...resto] = limpio.split(" - ");
  return resto.length ? { artista: artista.trim(), titulo: resto.join(" - ").trim() } : { titulo: limpio };
}

function textoId3(bytes) {
  const codigo = ["windows-1252", "utf-16", "utf-16be", "utf-8"][bytes[0]] || "utf-8";
  return new TextDecoder(codigo).decode(bytes.subarray(1)).split("\0")[0].trim();
}

function imagenId3(bytes, version) {
  let i = 1;
  if (version === 2) i += 3;
  else while (i < bytes.length && bytes[i]) i++;
  if (version > 2) i++;
  i++;
  if (bytes[0] === 1 || bytes[0] === 2) {
    while (i < bytes.length && (bytes[i] || bytes[i + 1])) i += 2;
    i += 2;
  } else {
    while (i < bytes.length && bytes[i]) i++;
    i++;
  }
  return new Blob([bytes.subarray(i)]);
}

const sinRelleno = (bytes) => bytes.filter((b, i) => !(b === 0 && bytes[i - 1] === 255));
const entero7 = (b, i) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
const entero8 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

async function leeId3(archivo) {
  const cabecera = new Uint8Array(await archivo.slice(0, 10).arrayBuffer());
  if (String.fromCharCode(...cabecera.subarray(0, 3)) !== "ID3") return {};
  const version = cabecera[3];
  let b = new Uint8Array(await archivo.slice(10, 10 + entero7(cabecera, 6)).arrayBuffer());
  if (cabecera[5] & 128 && version < 4) b = sinRelleno(b);
  let i = 0;
  if (cabecera[5] & 64 && version > 2) i = version === 4 ? entero7(b, 0) : entero8(b, 0) + 4;
  const largo = version === 2 ? 3 : 4;
  const claves = { TIT2: "titulo", TT2: "titulo", TPE1: "artista", TP1: "artista", TALB: "album", TAL: "album" };
  const datos = {};
  while (i + (version === 2 ? 6 : 10) < b.length && b[i]) {
    const clave = String.fromCharCode(...b.subarray(i, i + largo));
    let tamano = version === 2 ? (b[i + 3] << 16) | (b[i + 4] << 8) | b[i + 5] : version === 4 ? entero7(b, i + 4) : entero8(b, i + 4);
    const opciones = version === 2 ? 0 : b[i + 9];
    i += version === 2 ? 6 : 10;
    let trozo = b.subarray(i, i + tamano);
    i += tamano;
    if (!tamano || (version === 4 ? opciones & 12 : opciones & 192)) continue;
    if (version === 4 && opciones & 1) trozo = trozo.subarray(4);
    if (version === 4 && opciones & 2) trozo = sinRelleno(trozo);
    if (claves[clave]) datos[claves[clave]] = textoId3(trozo);
    if ((clave === "APIC" || clave === "PIC") && !datos.imagen) datos.imagen = imagenId3(trozo, version);
  }
  return datos;
}

function duracionDe(archivo) {
  return new Promise((bien) => {
    const url = URL.createObjectURL(archivo);
    const prueba = new Audio();
    const fin = (n) => {
      clearTimeout(limite);
      URL.revokeObjectURL(url);
      bien(Number.isFinite(n) ? Math.round(n) : 0);
    };
    const limite = setTimeout(() => fin(0), 8000);
    prueba.preload = "metadata";
    prueba.onloadedmetadata = () => fin(prueba.duration);
    prueba.onerror = () => fin(0);
    prueba.src = url;
  });
}

async function reduce(imagen, maximo, cuadrada) {
  const mapa = await createImageBitmap(imagen);
  const lado = Math.min(mapa.width, mapa.height);
  const [ancho, alto] = cuadrada ? [lado, lado] : [mapa.width, mapa.height];
  const escala = Math.min(1, maximo / Math.max(ancho, alto));
  const lienzo = document.createElement("canvas");
  lienzo.width = Math.round(ancho * escala);
  lienzo.height = Math.round(alto * escala);
  lienzo
    .getContext("2d")
    .drawImage(mapa, (mapa.width - ancho) / 2, (mapa.height - alto) / 2, ancho, alto, 0, 0, lienzo.width, lienzo.height);
  return new Promise((bien) => lienzo.toBlob(bien, "image/jpeg", 0.85));
}

// subida
function iniciaSubida(tipo, datos) {
  return drive(`${API_SUBIDA}?uploadType=resumable&fields=id,name,size,createdTime,description,appProperties`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Upload-Content-Type": tipo },
    body: JSON.stringify({ ...datos, parents: [carpeta] }),
  });
}

async function subeArchivo(blob, datos, alAvanzar) {
  const inicio = await iniciaSubida(blob.type, datos).catch(async (error) => {
    if (!error.sinPermiso || carpetas.length > 1) throw error;
    await creaCarpetaPropia();
    return iniciaSubida(blob.type, datos);
  });
  const destino = inicio.headers.get("Location");
  return new Promise((bien, mal) => {
    const envio = new XMLHttpRequest();
    envio.open("PUT", destino);
    envio.setRequestHeader("Content-Type", blob.type);
    envio.upload.onprogress = (e) => alAvanzar?.(Math.floor((e.loaded / e.total) * 100));
    envio.onerror = () => mal(new Fallo("Se ha cortado la subida."));
    envio.onload = () =>
      envio.status < 300 ? bien(JSON.parse(envio.responseText)) : mal(falloDeDrive(envio.status, envio.responseText));
    envio.send(blob);
  });
}

function anade(archivos) {
  const validos = [...archivos].filter((a) => /\.mp3$/i.test(a.name) || a.type === "audio/mpeg");
  if (validos.length < archivos.length) aviso("Solo se pueden añadir archivos MP3.");
  if (!validos.length) return;
  archivosPorSubir.push(...validos);
  subePendientes();
}

async function subePendientes() {
  if (subiendo || !archivosPorSubir.length) return;
  if (!hayToken()) return aviso("Conecta Drive para subir la música.");
  subiendo = true;
  let hechas = 0;
  let repetidas = 0;
  try {
    await sincronizando?.catch(() => {});
    if (!carpeta) await sincroniza();
    while (archivosPorSubir.length) {
      const archivo = archivosPorSubir[0];
      if (canciones.some((c) => c.archivo === archivo.name && c.tamano === archivo.size)) repetidas++;
      else {
        await subeCancion(archivo, hechas + 1, hechas + archivosPorSubir.length);
        hechas++;
      }
      archivosPorSubir.shift();
    }
    const partes = [];
    if (hechas) partes.push(`${plural(hechas)} en tu biblioteca.`);
    if (repetidas) partes.push(`${plural(repetidas)} ya ${repetidas === 1 ? "estaba" : "estaban"}.`);
    aviso(partes.join(" "));
  } catch (error) {
    muestraFallo(error);
    if (hayToken()) archivosPorSubir = [];
  } finally {
    subiendo = false;
    pintaConexion();
  }
}

async function subeCancion(archivo, numero, total) {
  const nombre = archivo.name;
  const muestra = (n) => ($("estado").textContent = `Subiendo ${numero} de ${total}: ${nombre}, ${n} %`);
  muestra(0);
  aviso(`Subiendo ${numero} de ${total}…`);
  const leidas = await leeId3(archivo).catch(() => ({}));
  const delNombre = datosDelNombre(nombre);
  const datos = {
    titulo: leidas.titulo || delNombre.titulo,
    artista: leidas.artista || (leidas.titulo ? "" : delNombre.artista) || "",
    album: leidas.album || "",
    duracion: await duracionDe(archivo),
  };
  const blob = archivo.slice(0, archivo.size, "audio/mpeg");
  const subido = await subeArchivo(blob, { name: nombre, mimeType: "audio/mpeg", description: JSON.stringify(datos) }, muestra);
  const portadas = new Map();
  if (leidas.imagen) {
    try {
      const imagen = await reduce(leidas.imagen, 500, true);
      const portada = await subeArchivo(imagen, {
        name: `portada ${subido.id}.jpg`,
        mimeType: "image/jpeg",
        appProperties: { portada: subido.id },
      });
      await (await caches.open(PORTADAS)).put(direccion("portadas", portada.id), new Response(imagen));
      portadas.set(subido.id, portada.id);
    } catch (error) {
      console.warn("Portada sin subir", error);
    }
  }
  canciones = [aCancion(subido, portadas), ...canciones.filter((c) => c.id !== subido.id)];
  await guardar("biblioteca", canciones);
  await guardaMusica(subido.id, blob).catch(muestraFallo);
  pinta();
}

// portadas
function portadaDibujada(c) {
  let n = 0;
  for (const letra of c.titulo + c.artista) n = (n * 31 + letra.codePointAt(0)) % 9973;
  const tono = n % 360;
  const claro = `hsl(${(tono + 150) % 360} 75% 82%)`;
  const formas = [
    `<circle cx="70" cy="30" r="34" fill="${claro}"/>`,
    `<path d="M0 100 100 20v80z" fill="${claro}"/>`,
    `<path d="M0 60h100v18H0zM0 88h100v6H0z" fill="${claro}"/>`,
    `<circle cx="50" cy="50" r="30" fill="none" stroke="${claro}" stroke-width="12"/>`,
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="hsl(${tono} 55% 28%)"/>${formas[n % 4]}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const portadaDe = (c) => urlsPortada.get(c.portada) || portadaDibujada(c);

let cargandoPortadas = false;
async function cargaPortadas() {
  if (cargandoPortadas) return;
  cargandoPortadas = true;
  try {
    const almacen = await caches.open(PORTADAS);
    for (const c of canciones) {
      if (!c.portada || urlsPortada.has(c.portada)) continue;
      let respuesta = await almacen.match(direccion("portadas", c.portada));
      if (!respuesta && hayToken() && !c.portada.startsWith("local-")) {
        const nueva = await drive(`${API}/${c.portada}?alt=media`);
        await almacen.put(direccion("portadas", c.portada), nueva.clone());
        respuesta = nueva;
      }
      if (!respuesta) continue;
      urlsPortada.set(c.portada, URL.createObjectURL(await respuesta.blob()));
      pintaCancion(c.id);
      if (c.id === actual) pintaActual();
    }
  } catch (error) {
    console.warn("Portadas pendientes", error);
  } finally {
    cargandoPortadas = false;
  }
}

// pintar
function creaFila(c, plantilla = "plantilla-cancion") {
  const fila = $(plantilla).content.firstElementChild.cloneNode(true);
  fila.dataset.id = c.id;
  rellenaFila(fila, c);
  return fila;
}

function rellenaFila(fila, c) {
  const bajada = descargadas.has(c.id);
  fila.classList.toggle("descargada", bajada);
  fila.classList.toggle("activa", c.id === actual);
  const imagen = fila.querySelector(".portada");
  const portada = portadaDe(c);
  if (imagen.src !== portada) imagen.src = portada;
  fila.querySelector(".titulo").textContent = c.titulo;
  fila.querySelector(".detalle").textContent = progresos.get(c.id) || c.artista || megas(c.tamano);
  const duracion = fila.querySelector(".duracion");
  if (!duracion) return;
  duracion.textContent = c.duracion ? reloj(c.duracion) : "";
  fila.querySelector(".gustar").setAttribute("aria-pressed", c.gusta);
  fila.querySelector(".descargar").ariaLabel = bajada ? "Quitar descarga" : "Descargar";
}

function pintaCancion(id) {
  const c = cancion(id);
  if (c) document.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach((fila) => rellenaFila(fila, c));
}

function ponLista(id, lista, plantilla) {
  $(id).replaceChildren(...lista.map((c) => creaFila(c, plantilla)));
}

function filtra(texto) {
  const palabras = normaliza(texto).split(/\s+/).filter(Boolean);
  return canciones.filter((c) => {
    const todo = normaliza(`${c.titulo} ${c.artista} ${c.album}`);
    return palabras.every((p) => todo.includes(p));
  });
}

function pintaBiblioteca() {
  const soloBajadas = $("filtro-descargadas").checked;
  const lista = filtra($("input-filtro").value).filter((c) => !soloBajadas || descargadas.has(c.id));
  ponLista("lista-canciones", lista);
  $("biblioteca-vacia").textContent = !canciones.length
    ? "Aún no hay canciones. Pulsa «Añadir MP3» para subir la primera."
    : soloBajadas && !descargadas.size
      ? "No hay canciones descargadas en este dispositivo."
      : "Ninguna canción coincide.";
  const total = canciones.reduce((suma, c) => suma + c.tamano, 0);
  $("resumen").textContent = canciones.length ? `${plural(canciones.length)}, ${megas(total)}` : plural(0);
  $("total-biblioteca").textContent = plural(canciones.length);
}

function pintaGustadas() {
  const lista = canciones.filter((c) => c.gusta);
  ponLista("lista-gustadas", lista);
  $("resumen-gustadas").textContent = $("total-gustadas").textContent = plural(lista.length);
}

function pintaInicio() {
  ponLista("lista-nuevas", canciones.slice(0, 5));
  ponLista("lista-recientes", recientes.map(cancion).filter(Boolean), "plantilla-tarjeta");
}

function pintaBusqueda() {
  const texto = $("input-busqueda").value.trim();
  const lista = texto ? filtra(texto) : [];
  ponLista("resultados", lista);
  $("estado-busqueda").textContent = lista.length ? plural(lista.length) : "";
  $("resultados-vacio").textContent = texto
    ? `Nada en tu biblioteca coincide con «${texto}».`
    : "Busca por canción, artista o álbum en tu biblioteca.";
}

function pintaEspacio() {
  const bajadas = canciones.filter((c) => descargadas.has(c.id));
  const total = bajadas.reduce((suma, c) => suma + c.tamano, 0);
  $("espacio-usado").textContent = bajadas.length ? `${megas(total)} en ${plural(bajadas.length)}` : "0 MB";
}

function pintaConexion() {
  const conectada = hayToken();
  const antes = preferencias.conectada;
  $("login").hidden = conectada;
  $("login-titulo").textContent = antes ? "Reconecta tu Drive" : "Conecta tu Drive";
  $("login-texto").textContent = antes
    ? "La conexión caduca cada hora. Lo descargado sigue sonando."
    : "Entra con Google para ver tus canciones.";
  $("btn-login").textContent = antes ? "Reconectar Drive" : "Conectar con Google";
  $("btn-reconectar").textContent = antes ? "Reconectar" : "Conectar";
  $("estado-drive").textContent = conectada ? preferencias.cuenta || "Conectada" : antes ? "Conexión caducada" : "Sin conectar";
  const hora = preferencias.actualizada
    ? new Date(preferencias.actualizada).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })
    : "";
  $("ultima-actualizacion").textContent = hora || "Nunca";
  if (subiendo) return;
  $("estado").textContent = conectada
    ? hora && `Actualizada: ${hora}`
    : antes
      ? "Reconecta Drive para actualizar."
      : "Sin conectar";
}

function pinta() {
  pintaInicio();
  pintaBiblioteca();
  pintaGustadas();
  pintaBusqueda();
  pintaEspacio();
  pintaActual();
  cargaPortadas();
}

// reproductor
function silencio() {
  const b = new DataView(new ArrayBuffer(844));
  const escribe = (i, t) => [...t].forEach((l, k) => b.setUint8(i + k, l.charCodeAt(0)));
  escribe(0, "RIFF");
  b.setUint32(4, 836, true);
  escribe(8, "WAVEfmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true);
  b.setUint32(28, 8000, true);
  b.setUint16(32, 1, true);
  b.setUint16(34, 8, true);
  escribe(36, "data");
  b.setUint32(40, 800, true);
  for (let i = 44; i < 844; i++) b.setUint8(i, 128);
  return URL.createObjectURL(new Blob([b], { type: "audio/wav" }));
}
const SILENCIO = silencio();

function mezcla(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

function ordenaCola(primera = actual) {
  cola = preferencias.aleatorio ? [primera, ...mezcla(origen.filter((id) => id !== primera))] : [...origen];
}

function reproduceLista(ids, id = ids[0]) {
  if (!ids.length) return aviso("Aquí no hay canciones todavía.");
  origen = ids;
  ordenaCola(id);
  suena(id);
}

function reproduceMezclada(ids) {
  if (!ids.length) return aviso("Aquí no hay canciones todavía.");
  prefiere("aleatorio", true);
  pintaModos();
  reproduceLista(ids, ids[Math.floor(Math.random() * ids.length)]);
}

function paraTodo() {
  turno++;
  cancelar?.abort();
  cargando = false;
  actual = null;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  pintaPlay();
  pintaActual();
}

async function suena(id) {
  const mio = ++turno;
  const anterior = actual;
  cancelar?.abort();
  cancelar = new AbortController();
  actual = id;
  cargando = true;
  pintaCancion(anterior);
  pintaCancion(id);
  pintaActual("Cargando…");
  pintaTiempo(0, cancion(id).duracion);
  const directa = descargadas.has(id) && navigator.serviceWorker?.controller;
  try {
    let fuente = direccion("musica", id);
    if (!directa) {
      audio.loop = true;
      audio.src = SILENCIO;
      audio.play().catch(() => {});
      const guardada = await (await caches.open(MUSICA)).match(fuente);
      const blob = guardada
        ? await guardada.blob()
        : await baja(id, (n) => mio === turno && pintaActual(`Cargando ${n} %`), cancelar.signal);
      if (mio !== turno) return;
      fuente = URL.createObjectURL(blob);
    }
    audio.loop = false;
    audio.src = fuente;
    URL.revokeObjectURL(urlAudio);
    urlAudio = directa ? "" : fuente;
    cargando = false;
    pintaActual();
    await audio.play();
    recientes = [id, ...recientes.filter((r) => r !== id)].slice(0, 12);
    await guardar("recientes", recientes);
    pintaInicio();
  } catch (error) {
    if (mio !== turno || error.name === "AbortError") return;
    if (error.name === "NotAllowedError") return aviso("Pulsa play para empezar.");
    cargando = false;
    audio.loop = false;
    audio.pause();
    audio.removeAttribute("src");
    pintaActual();
    muestraFallo(error);
  }
}

const disponible = (id) => cancion(id) && (descargadas.has(id) || (hayToken() && navigator.onLine));

function salta(paso, solo = false) {
  if (!actual) return;
  if (paso < 0 && audio.currentTime > 3 && !cargando) return void (audio.currentTime = 0);
  const lugar = cola.indexOf(actual);
  for (let n = 1; n <= cola.length; n++) {
    const destino = lugar + paso * n;
    if (solo && preferencias.repetir !== "todo" && destino >= cola.length) return;
    const id = cola[((destino % cola.length) + cola.length) % cola.length];
    if (disponible(id)) return void suena(id);
  }
  aviso("No hay más canciones disponibles sin conexión.");
}

function alternaPlay() {
  if (!actual) return reproduceLista(canciones.map((c) => c.id));
  if (cargando) return;
  if (!audio.getAttribute("src")) return void suena(actual);
  if (audio.paused) audio.play().catch(muestraFallo);
  else audio.pause();
}

function pintaActual(detalle) {
  const c = cancion(actual);
  for (const sufijo of ["actual", "grande"]) {
    $(`cancion-${sufijo}`).textContent = c ? c.titulo : "Nada en reproducción";
    $(`detalle-${sufijo}`).textContent = c ? detalle || c.artista || c.album : "";
  }
  for (const id of ["portada-actual", "portada-grande", "fondo-portada"]) {
    const imagen = $(id);
    imagen.hidden = !c;
    if (!c) imagen.removeAttribute("src");
    else if (imagen.src !== portadaDe(c)) imagen.src = portadaDe(c);
  }
  for (const id of ["btn-gustar", "btn-gustar-grande"]) {
    $(id).disabled = !c;
    $(id).setAttribute("aria-pressed", Boolean(c?.gusta));
  }
  $("btn-borrar-cancion").disabled = !c;
  document.title = c ? `${c.titulo} · Azahar` : "Azahar";
  if (!c) pintaTiempo(0, 0);
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = c
    ? new MediaMetadata({
        title: c.titulo,
        artist: c.artista,
        album: c.album,
        artwork: urlsPortada.has(c.portada)
          ? [{ src: urlsPortada.get(c.portada), sizes: "500x500", type: "image/jpeg" }]
          : [{ src: new URL("icon-512.png", BASE).href, sizes: "512x512", type: "image/png" }],
      })
    : null;
}

function pintaTiempo(segundos, total) {
  const parte = total ? (segundos / total) * 100 : 0;
  for (const sufijo of ["", "-grande"]) {
    $(`tiempo-actual${sufijo}`).textContent = reloj(segundos);
    $(`tiempo-total${sufijo}`).textContent = reloj(total);
    $(`progreso${sufijo}`).value = parte;
    $(`progreso${sufijo}`).style.setProperty("--avance", `${parte}%`);
  }
}

function pintaPlay() {
  for (const id of ["btn-play", "btn-play-grande"]) {
    $(id).classList.toggle("sonando", !audio.paused);
    $(id).ariaLabel = audio.paused ? "Reproducir" : "Pausar";
  }
}

function pintaModos() {
  const nombres = { todo: "Repetir: toda la lista", una: "Repetir: esta canción" };
  for (const sufijo of ["", "-grande"]) {
    const mezclado = $(`btn-aleatorio${sufijo}`);
    mezclado.classList.toggle("marcado", Boolean(preferencias.aleatorio));
    mezclado.setAttribute("aria-pressed", Boolean(preferencias.aleatorio));
    const repetir = $(`btn-repetir${sufijo}`);
    repetir.classList.toggle("marcado", Boolean(preferencias.repetir));
    repetir.dataset.modo = preferencias.repetir || "";
    repetir.ariaLabel = nombres[preferencias.repetir] || "Repetir: no";
  }
}

const total = () => (Number.isFinite(audio.duration) ? audio.duration : cancion(actual)?.duracion || 0);

audio.addEventListener("play", pintaPlay);
audio.addEventListener("pause", pintaPlay);
audio.addEventListener("timeupdate", () => {
  if (!cargando && !arrastrando && actual) pintaTiempo(audio.currentTime, total());
});
audio.addEventListener("loadedmetadata", () => {
  if (!cargando && actual) pintaTiempo(audio.currentTime, total());
});
audio.addEventListener("ended", () => {
  if (cargando) return;
  if (preferencias.repetir === "una") {
    audio.currentTime = 0;
    return void audio.play();
  }
  if ($("ajuste-continuar").checked) salta(1, true);
});
audio.addEventListener("error", async () => {
  if (cargando || !actual || !audio.getAttribute("src")) return;
  const guardada = await (await caches.open(MUSICA)).match(direccion("musica", actual));
  if (!guardada) {
    descargadas.delete(actual);
    pintaCancion(actual);
    pintaEspacio();
  }
  aviso(guardada ? "No se puede reproducir este archivo." : "La descarga ya no está. Pulsa play para volver a cargarla.");
  audio.removeAttribute("src");
});

for (const sufijo of ["", "-grande"]) {
  $(`btn-play${sufijo}`).addEventListener("click", alternaPlay);
  $(`btn-siguiente${sufijo}`).addEventListener("click", () => salta(1));
  $(`btn-anterior${sufijo}`).addEventListener("click", () => salta(-1));
  $(`btn-gustar${sufijo}`).addEventListener("click", () => cambiaGusto(actual).catch(muestraFallo));
  $(`btn-aleatorio${sufijo}`).addEventListener("click", () => {
    prefiere("aleatorio", !preferencias.aleatorio);
    if (actual) ordenaCola();
    pintaModos();
  });
  $(`btn-repetir${sufijo}`).addEventListener("click", () => {
    const modos = ["", "todo", "una"];
    prefiere("repetir", modos[(modos.indexOf(preferencias.repetir || "") + 1) % 3]);
    pintaModos();
  });
  const barra = $(`progreso${sufijo}`);
  barra.addEventListener("input", () => {
    arrastrando = true;
    pintaTiempo((barra.value / 100) * total(), total());
  });
  barra.addEventListener("change", () => {
    arrastrando = false;
    if (actual && !cargando && audio.getAttribute("src")) audio.currentTime = (barra.value / 100) * total();
  });
}

$("volumen").addEventListener("input", () => {
  audio.volume = $("volumen").value / 100;
  $("volumen").style.setProperty("--avance", `${$("volumen").value}%`);
  prefiere("volumen", $("volumen").value);
});

if ("mediaSession" in navigator) {
  const acciones = {
    play: () => audio.paused && alternaPlay(),
    pause: () => audio.pause(),
    previoustrack: () => salta(-1),
    nexttrack: () => salta(1),
    seekto: (d) => (audio.currentTime = d.seekTime),
  };
  for (const [nombre, accion] of Object.entries(acciones)) {
    try {
      navigator.mediaSession.setActionHandler(nombre, accion);
    } catch {}
  }
}

// listas
document.addEventListener("click", (e) => {
  const boton = e.target.closest(".reproducir, .gustar, .descargar");
  const fila = boton?.closest("[data-id]");
  if (!fila) return;
  const id = fila.dataset.id;
  if (boton.matches(".gustar")) return void cambiaGusto(id).catch(muestraFallo);
  if (boton.matches(".descargar")) {
    if (descargadas.has(id)) return void quitaDescarga(id);
    if (!hayToken()) return aviso("Reconecta Drive para descargar.");
    return descarga(id);
  }
  if (id === actual && !cargando && audio.getAttribute("src")) return alternaPlay();
  reproduceLista([...fila.parentElement.children].map((f) => f.dataset.id), id);
});

const idsDe = (lista) => [...$(lista).children].map((f) => f.dataset.id);
$("btn-reproducir-todo").addEventListener("click", () => reproduceLista(idsDe("lista-canciones")));
$("btn-aleatorio-todo").addEventListener("click", () => reproduceMezclada(idsDe("lista-canciones")));
$("btn-reproducir-gustadas").addEventListener("click", () => reproduceLista(idsDe("lista-gustadas")));
$("btn-aleatorio-gustadas").addEventListener("click", () => reproduceMezclada(idsDe("lista-gustadas")));

$("input-filtro").addEventListener("input", pintaBiblioteca);
$("filtro-todas").addEventListener("change", pintaBiblioteca);
$("filtro-descargadas").addEventListener("change", pintaBiblioteca);
$("input-busqueda").addEventListener("input", pintaBusqueda);
$("input-busqueda").addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());
$("btn-buscar").addEventListener("click", pintaBusqueda);

$("btn-login").addEventListener("click", conecta);
$("btn-reconectar").addEventListener("click", conecta);
for (const id of ["btn-actualizar", "btn-actualizar-ajustes"]) {
  $(id).addEventListener("click", () => {
    if (!hayToken()) return conecta();
    if (subiendo) return aviso("Espera a que termine la subida.");
    sincroniza().then(() => aviso("Biblioteca actualizada."), muestraFallo);
  });
}

$("btn-anadir").addEventListener("click", () => (hayToken() ? $("input-mp3").click() : conecta()));
$("input-mp3").addEventListener("change", (e) => {
  anade(e.target.files);
  e.target.value = "";
});
$("btn-borrar-cancion").addEventListener("click", () => borraCancion(actual).catch(muestraFallo));
$("btn-borrar-descargas").addEventListener("click", () => borraDescargas().catch(muestraFallo));

document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  if (e.dataTransfer.files.length) anade(e.dataTransfer.files);
});

// ajustes
const INTERRUPTORES = ["ajuste-desenfoque", "ajuste-movimiento", "ajuste-continuar", "ajuste-descargar-gustadas"];
let hayFoto = false;

function aplicaPreferencias() {
  for (const grupo of ["fondo", "brillo", "acento"]) {
    const elegido = $(preferencias[grupo] || "");
    if (elegido) elegido.checked = true;
    document.querySelectorAll(`input[name="${grupo}"]`).forEach((opcion) =>
      opcion.addEventListener("change", () => {
        if (opcion.id !== "fondo-foto" || hayFoto) prefiere(grupo, opcion.id);
      })
    );
  }
  for (const id of INTERRUPTORES) {
    if (id in preferencias) $(id).checked = preferencias[id];
    $(id).addEventListener("change", () => prefiere(id, $(id).checked));
  }
  $("ajuste-descargar-gustadas").addEventListener("change", (e) => e.target.checked && descargaGustadas());
  const volumen = preferencias.volumen ?? 100;
  $("volumen").value = volumen;
  $("volumen").style.setProperty("--avance", `${volumen}%`);
  audio.volume = volumen / 100;
  pintaModos();
}

let urlFoto = "";
async function ponFoto() {
  const foto = await (await caches.open(DATOS)).match(direccion("datos", "foto"));
  if (!foto) return;
  hayFoto = true;
  URL.revokeObjectURL(urlFoto);
  urlFoto = URL.createObjectURL(await foto.blob());
  $("fondo-propio").src = urlFoto;
  $("fondo-propio").hidden = false;
  $("fondo-foto").nextElementSibling.style.backgroundImage = `url("${urlFoto}")`;
}

let fotoElegida = false;
$("fondo-foto").addEventListener("click", () => {
  if (!hayFoto || fotoElegida) $("input-foto").click();
  fotoElegida = hayFoto;
});
document.querySelectorAll('input[name="fondo"]:not(#fondo-foto)').forEach((opcion) =>
  opcion.addEventListener("change", () => (fotoElegida = false))
);
function vuelveAlFondo() {
  if (!hayFoto) $(preferencias.fondo || "fondo-onix").checked = true;
}
$("input-foto").addEventListener("cancel", vuelveAlFondo);
$("input-foto").addEventListener("change", async (e) => {
  const [archivo] = e.target.files;
  e.target.value = "";
  if (!archivo) return vuelveAlFondo();
  try {
    const foto = await reduce(archivo, 1920, false);
    await (await caches.open(DATOS)).put(direccion("datos", "foto"), new Response(foto));
    await ponFoto();
    fotoElegida = true;
    prefiere("fondo", "fondo-foto");
  } catch {
    vuelveAlFondo();
    aviso("No se puede usar esa imagen. Prueba con un JPG o un PNG.");
  }
});

// navegación
let pantalla = "inicio";
let altura = 0;
let enReproductor = false;
function cambiaPantalla() {
  const nueva = location.hash.slice(1) || "inicio";
  if (nueva === "reproductor") {
    enReproductor = true;
    return;
  }
  const vuelve = enReproductor && nueva === pantalla;
  enReproductor = false;
  pantalla = nueva;
  $("btn-cerrar").href = `#${pantalla}`;
  window.scrollTo(0, vuelve ? altura : 0);
  document.querySelectorAll(".menu a").forEach((a) =>
    a.hash === `#${pantalla}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")
  );
}
window.addEventListener("hashchange", cambiaPantalla);
window.addEventListener("scroll", () => {
  if (location.hash !== "#reproductor") altura = window.scrollY;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && location.hash === "#reproductor") location.hash = pantalla;
});

window.addEventListener("beforeunload", (e) => subiendo && e.preventDefault());
window.addEventListener("online", () => {
  cargaGoogle();
  refresca();
});
document.addEventListener("visibilitychange", refresca);

function refresca() {
  if (document.visibilityState === "visible" && navigator.onLine && hayToken() && !subiendo) sincroniza().catch(console.warn);
}

async function arranca() {
  aplicaPreferencias();
  const respuesta = recogeRespuesta();
  cambiaPantalla();
  navigator.serviceWorker?.register("sw.js", { updateViaCache: "none" }).catch(console.error);
  const sesion = JSON.parse(sessionStorage.getItem("azahar-token") || "null");
  if (sesion && sesion.caducaEn > Date.now()) {
    ({ token, caducaEn } = sesion);
    programaCaducidad();
  }
  canciones = await leer("biblioteca", []);
  recientes = await leer("recientes", []);
  pendientes = await leer("pendientes", {});
  etiquetas = await leer("etiquetas", {});
  for (const { url } of await (await caches.open(MUSICA)).keys()) descargadas.add(decodeURIComponent(url.split("/").pop()));
  await ponFoto();
  fotoElegida = $("fondo-foto").checked;
  pinta();
  pintaConexion();
  await cargaConfig();
  cargaGoogle();
  if (respuesta) await alConectar(respuesta);
  else refresca();
  setInterval(refresca, 60000);
}

arranca().catch(muestraFallo);
