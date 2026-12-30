const APP = "azahar-app-1";
const FIJOS = [
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
  "fondos/onix.webp",
  "fondos/seda.webp",
  "fondos/aurora.webp",
  "fondos/cumbres.webp",
  "fondos/levante.webp",
  "fondos/cosmos.webp",
];
const CAMBIAN = ["./", "app.js", "config.js", "manifest.json"];
const BASE = self.registration.scope;

self.addEventListener("install", (e) => {
  const peticiones = [...FIJOS, ...CAMBIAN].map((ruta) => new Request(ruta, { cache: "reload" }));
  e.waitUntil(caches.open(APP).then((c) => c.addAll(peticiones)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  const limpia = async () => {
    for (const nombre of await caches.keys()) {
      if (nombre.startsWith("azahar-app-") && nombre !== APP) await caches.delete(nombre);
    }
    await self.clients.claim();
  };
  e.waitUntil(limpia());
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(BASE)) return;
  const ruta = new URL(e.request.url).pathname.slice(new URL(BASE).pathname.length);
  if (ruta.startsWith("musica/")) e.respondWith(musica(e.request));
  else if (FIJOS.includes(ruta)) e.respondWith(primeroCache(ruta));
  else e.respondWith(primeroRed(e.request, ruta === "index.html" ? "./" : ruta || "./"));
});

async function musica(peticion) {
  const guardada = await (await caches.open("azahar-musica")).match(peticion.url);
  if (!guardada) return new Response("", { status: 404 });
  const rango = /bytes=(\d*)-(\d*)/.exec(peticion.headers.get("range") || "");
  if (!rango) return guardada;
  const blob = await guardada.blob();
  const inicio = rango[1] ? Number(rango[1]) : Math.max(0, blob.size - Number(rango[2]));
  const fin = rango[1] && rango[2] ? Math.min(Number(rango[2]), blob.size - 1) : blob.size - 1;
  if (inicio > fin) return new Response("", { status: 416, headers: { "Content-Range": `bytes */${blob.size}` } });
  return new Response(blob.slice(inicio, fin + 1), {
    status: 206,
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Length": fin - inicio + 1,
      "Content-Range": `bytes ${inicio}-${fin}/${blob.size}`,
      "Content-Type": "audio/mpeg",
    },
  });
}

async function primeroCache(ruta) {
  const cache = await caches.open(APP);
  const guardada = await cache.match(ruta);
  if (guardada) return guardada;
  const respuesta = await fetch(ruta);
  if (respuesta.ok) await cache.put(ruta, respuesta.clone());
  return respuesta;
}

async function primeroRed(peticion, ruta) {
  const cache = await caches.open(APP);
  try {
    const respuesta = await fetch(peticion.url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (respuesta.ok) await cache.put(ruta, respuesta.clone());
    return respuesta;
  } catch {
    return (await cache.match(ruta)) || Response.error();
  }
}
