#!/usr/bin/env python3
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path

from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

SCOPES = ["https://www.googleapis.com/auth/drive"]


def safe_title(title: str) -> str:
    keep = "".join(c for c in title if c.isalnum() or c in " -_")
    return keep.strip()[:80] or "audio"


def get_metadata(url: str, cookies_file):
    cmd = ["yt-dlp", "--skip-download", "--print", "%(id)s", "--print", "%(title)s", url]
    if cookies_file:
        cmd += ["--cookies", str(cookies_file)]
    out = subprocess.check_output(cmd, text=True).strip().splitlines()
    video_id = out[0].strip() if out else ""
    title = out[1].strip() if len(out) > 1 else video_id
    return video_id, title


def download_mp3(url: str, cookies_file, workdir: Path, video_id: str) -> Path:
    outtmpl = str(workdir / f"{video_id}.%(ext)s")
    cmd = ["yt-dlp", "-x", "--audio-format", "mp3", "--audio-quality", "192K",
           "--no-playlist", "-o", outtmpl, url]
    if cookies_file:
        cmd += ["--cookies", str(cookies_file)]
    subprocess.run(cmd, check=True)
    mp3 = workdir / f"{video_id}.mp3"
    if not mp3.exists():
        found = list(workdir.glob("*.mp3"))
        if not found:
            raise RuntimeError("yt-dlp no generó ningún MP3")
        mp3 = found[0]
    return mp3


def main():
    url = os.environ.get("VIDEO_URL", "").strip()
    refresh_token = os.environ.get("GDRIVE_REFRESH_TOKEN", "").strip()
    client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    folder_id = os.environ.get("GDRIVE_FOLDER_ID", "").strip()
    cookies_txt = os.environ.get("YTDLP_COOKIES", "").strip()

    if not url:
        print("ERROR: falta VIDEO_URL"); sys.exit(1)
    if not all([refresh_token, client_id, client_secret, folder_id]):
        print("ERROR: faltan secrets de Google Drive"); sys.exit(1)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        cookies_file = None
        if cookies_txt:
            cookies_file = tmp_path / "cookies.txt"
            cookies_file.write_text(cookies_txt)

        print("→ Obteniendo metadatos…")
        video_id, title = get_metadata(url, cookies_file)
        if not video_id:
            raise RuntimeError("No se pudo obtener el ID del vídeo")
        print(f"  video_id={video_id} title={title}")

        creds = Credentials(
            token=None,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=client_id,
            client_secret=client_secret,
            scopes=SCOPES,
        )
        drive = build("drive", "v3", credentials=creds, cache_discovery=False)

        existing = drive.files().list(
            q=f"name contains '[{video_id}]' and '{folder_id}' in parents and trashed = false",
            fields="files(id, name)", pageSize=10,
        ).execute().get("files", [])
        if existing:
            print(f"⚠️ Ya existe: {existing[0]['name']} — saltando.")
            sys.exit(0)

        print("→ Descargando audio…")
        mp3_path = download_mp3(url, cookies_file, tmp_path, video_id)

        final_name = f"{safe_title(title)} [{video_id}].mp3"
        print(f"→ Subiendo a Drive como «{final_name}»…")
        media = MediaFileUpload(str(mp3_path), mimetype="audio/mpeg", resumable=True)
        uploaded = drive.files().create(
            body={"name": final_name, "parents": [folder_id]},
            media_body=media,
            fields="id, name, size",
        ).execute()
        print(f"  subido: id={uploaded['id']} size={uploaded['size']}")

        libs = drive.files().list(
            q=f"name = 'library.json' and '{folder_id}' in parents and trashed = false",
            fields="files(id)", pageSize=10,
        ).execute().get("files", [])

        if libs:
            lib_id = libs[0]["id"]
            raw = drive.files().get_media(fileId=lib_id).execute()
            try:
                library = json.loads(raw) if raw else []
            except Exception:
                library = []
        else:
            lib_id = None
            library = []

        library.append({
            "title": safe_title(title),
            "file": final_name,
            "size": int(uploaded["size"]),
            "video_id": video_id,
            "added_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        })

        content = json.dumps(library, ensure_ascii=False, indent=2).encode("utf-8")
        media_json = MediaFileUpload(BytesIO(content), mimetype="application/json")

        if lib_id:
            drive.files().update(fileId=lib_id, media_body=media_json).execute()
            print("→ library.json actualizado")
        else:
            drive.files().create(
                body={"name": "library.json", "parents": [folder_id]},
                media_body=media_json,
            ).execute()
            print("→ library.json creado")

    print("✅ Listo")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as e:
        print(f"❌ yt-dlp falló: {e}"); sys.exit(1)
    except Exception as e:
        print(f"❌ Error: {e}"); sys.exit(1)
