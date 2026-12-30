# Azahar

Reproductor de música personal. Tus MP3 se guardan en tu Google Drive y se escuchan en el móvil y en el ordenador, también sin internet.

No tiene servidor ni coste. Este repositorio solo guarda código, nunca música.

## 1. Subir la app a GitHub

1. Descomprime `azahar.zip` en tu ordenador.
2. Entra en <https://github.com/new>.
3. En **Repository name** escribe `azahar`. Elige **Public** y pulsa **Create repository**.
4. Pulsa el enlace **uploading an existing file**.
5. Abre la carpeta descomprimida, selecciona todo su contenido y arrástralo a la página. Incluye la carpeta `fondos`.
6. Pulsa **Commit changes**.
7. Entra en **Settings → Pages**.
8. En **Branch** elige `main` y `/ (root)`. Pulsa **Save**.
9. Espera un par de minutos y abre `https://robertoalonso1.github.io/azahar/`. Verás la app sin canciones.

## 2. Crear el acceso a Google

Usa siempre la cuenta de Google donde quieres guardar la música.

### Modo Personal (recomendado)

Solo funciona con tu cuenta, no muestra el aviso de «app no verificada» y el permiso no caduca a los 7 días.

1. Entra en <https://console.cloud.google.com/auth/overview/personal>.
2. Deja que cree un proyecto nuevo.
3. En el tipo de aplicación elige **Web application** (Aplicación web).
4. En **Authorized redirect URIs** (URI de redireccionamiento autorizados) añade, con la barra final:
   `https://robertoalonso1.github.io/azahar/`
5. Acepta las condiciones y pulsa **Continue**.
6. Copia el **Client ID**. Termina en `.apps.googleusercontent.com`.
7. Entra en <https://console.cloud.google.com/auth/clients>, comprueba arriba que está elegido ese proyecto y abre el cliente.
8. En **Authorized JavaScript origins** (Orígenes autorizados de JavaScript) añade, sin barra final:
   `https://robertoalonso1.github.io`
9. Pulsa **Save**.

El **Client secret** no se usa en esta app. No lo pegues en ningún archivo del repositorio.

### Si no te aparece el modo Personal

1. Crea un proyecto en <https://console.cloud.google.com/projectcreate>.
2. Entra en <https://console.cloud.google.com/auth/overview> y pulsa **Get started**.
3. Pon `Azahar` como nombre, tu correo y el tipo **External**.
4. En **Audience** pulsa **Publish app**. En modo Testing el permiso caduca a los 7 días.
5. En **Clients** pulsa **Create client**, elige **Web application** y pon las dos direcciones de los pasos 4 y 8 anteriores.
6. Copia el **Client ID**.

Al conectar verás «Google no ha verificado esta aplicación». Pulsa **Configuración avanzada** y después **Ir a Azahar**.

### Activar Google Drive

1. Entra en <https://console.cloud.google.com/apis/library/drive.googleapis.com>.
2. Comprueba arriba que está elegido el mismo proyecto.
3. Pulsa **Enable** (Habilitar).

## 3. Revisar `config.js`

Ya viene relleno. Para cambiar un valor, ábrelo en GitHub, pulsa el lápiz, edítalo y pulsa **Commit changes**.

| Campo | Para qué sirve |
|---|---|
| `GOOGLE_CLIENT_ID` | Obligatorio. Conecta con tu Drive. |
| `GDRIVE_FOLDER_ID` | Carpeta de Drive con tu música. Si lo dejas vacío, la app busca o crea la carpeta `Azahar`. |
| `YOUTUBE_API_KEY` | La app no lo usa. |
| `GITHUB_REPO` | La app no lo usa. |

Este archivo es público. No pongas aquí contraseñas ni el Client secret. Si dejas una clave de API, restríngela antes en <https://console.cloud.google.com/apis/credentials>: por sitio web, a `https://robertoalonso1.github.io/*`, y solo a la API que necesite.

## 4. Usar la app

1. Abre `https://robertoalonso1.github.io/azahar/` y pulsa **Conectar con Google**.
2. Acepta los dos permisos de Drive. Si salen casillas, márcalas todas:
   - **Ver tus archivos:** para encontrar toda la música de la carpeta.
   - **Gestionar los archivos creados por la app:** para subir MP3 y guardar tus «Me gusta».
3. Entra en **Biblioteca** y pulsa **Añadir MP3**. En el ordenador también puedes arrastrarlos a la ventana.

El título, el artista y la portada se leen del propio MP3. Si no los tiene, se usa el nombre del archivo. El formato `Artista - Título.mp3` se reconoce solo.

- **⬇** guarda la canción en ese dispositivo. **✓** indica que ya suena sin internet; si lo pulsas, quita esa copia.
- La **papelera** está en el reproductor grande. Manda la canción a la papelera de Drive.
- La conexión caduca cada hora, más o menos. Pulsa **Reconectar Drive** para sincronizar. Lo descargado suena siempre.

## 5. Instalarla

- **iPhone:** abre la dirección en Safari, pulsa **Compartir** y **Añadir a pantalla de inicio**. Conecta Drive y descarga la música desde la app ya instalada, porque no comparte datos con Safari.
- **Android:** abre la dirección en Chrome, menú **⋮** e **Instalar aplicación**.
- **Ordenador:** en Chrome o Edge, pulsa el icono de instalar de la barra de direcciones.

## MP3 que llegan a Drive por otra vía

Los MP3 que otro programa, o tú a mano, dejéis en tu carpeta de música también aparecen.

1. La carpeta es la indicada en `GDRIVE_FOLDER_ID`.
2. Si Google no deja que la app escriba en esa carpeta, crea otra llamada `Azahar app` y usa las dos. No la borres: guarda lo que subes desde la app y tus «Me gusta».
3. Su artista y su portada aparecen después de escucharlos o descargarlos por primera vez.
4. Para borrarlos, hazlo desde Google Drive.

## Si algo falla

| Mensaje | Solución |
|---|---|
| Falta poner tu GOOGLE_CLIENT_ID | Repite el apartado 3. |
| `origin_mismatch` | Revisa el origen: `https://robertoalonso1.github.io`, sin barra final. |
| `redirect_uri_mismatch` | Revisa la redirección: `https://robertoalonso1.github.io/azahar/`, con barra final. |
| `client_user_mismatch` | Entra con la cuenta que creó el proyecto. |
| Activa la API de Google Drive | Repite «Activar Google Drive» y espera unos minutos. |
| No encuentro tu carpeta | Revisa `GDRIVE_FOLDER_ID` y que la carpeta sea de la cuenta conectada. |
| Faltan permisos de Drive | Conecta otra vez y marca todas las casillas. |
| El navegador ha bloqueado la ventana | Permite las ventanas emergentes para esta página. |

Los cambios en Google pueden tardar unos minutos en aplicarse.

   
