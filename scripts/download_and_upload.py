#!/usr/bin/env python3
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request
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


def split_artist_title(title: str):
    t = re.sub(r"\s*[\(\[]\s*(official|lyric|audio|video|hd|hq|remaster(ed)?|live|acoustic).*?[\)\]]", "", title, flags=re.I).strip()
    if " - " in t:
        a, r = t.split(" - ", 1)
        return a.strip(), r.strip()
    return "", t.strip()


def yt_dlp_flat(url: str, cookies_file):
    cmd = ["yt-dlp", "--flat-playlist", "--dump-json", url]
    if cookies_file:
        cmd += ["--cookies", str(cookies_file)]
    out = subprocess.check_output(cmd, text=True)
    entries = []
    for line in out.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            data = json.loads(line)
        except Exception:
            continue
        if data.get("_type") == "playlist":
            for e in data.get("entries", []) or []:
                if e and e.get("id"):
                    entries.append({"id": e["id"], "title": e.get("title") or e["id"]})
        elif data.get("id"):
            entries.append({"id": data["id"], "title": data.get("title") or data["id"]})
    seen, result = set(), []
    for e in entries:
        if e["id"] in seen:
            continue
        seen.add(e["id"])
        result.append(e)
    return result


def download_mp3(video_id, cookies_file, workdir: Path):
    url = f"https://www.youtube.com/watch?v={video_id}"
    outtmpl = str(workdir / f"{video_id}.%(ext)s")
    cmd = ["yt-dlp", "-x", "--audio-format", "mp3", "--audio-quality", "192K",
           "--no-playlist", "--write-info-json", "-o", outtmpl, url]
    if cookies_file:
        cmd += ["--cookies", str(cookies_file)]
    subprocess.run(cmd, check=True)
    mp3 = workdir / f"{video_id}.mp3"
    if not mp3.exists():
        found = list(workdir.glob("*.mp3"))
        if not found:
            raise RuntimeError("yt-dlp no generó ningún MP3")
        mp3 = found[0]
    info_path = workdir / f"{video_id}.info.json"
    info = {}
    if info_path.exists():
        try:
            info = json.loads(info_path.read_text())
        except Exception:
            info = {}
    return mp3, info


def list_drive_files(drive, folder_id):
    files, token = [], None
    while True:
        p = {"q": f"'{folder_id}' in parents and trashed = false",
             "fields": "nextPageToken,files(id,name,mimeType,size)",
             "pageSize": 1000}
        if token:
            p["pageToken"] = token
        res = drive.files().list(**p).execute()
        files.extend(res.get("files", []))
        token = res.get("nextPageToken")
        if not token:
            break
    return files


def existing_video_ids(files):
    ids = set()
    for f in files:
        m = re.search(r"\[([^\]]+)\]\.mp3$", f["name"])
        if m:
            ids.add(m.group(1))
    return ids


def download_cover(url, workdir: Path):
    if not url:
        return None
    try:
        with urllib.request.urlopen(url, timeout=15) as r:
            data = r.read()
        p = workdir / "cover.jpg"
        p.write_bytes(data)
        return p
    except Exception as e:
        print(f"  portada fallida: {e}")
        return None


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

        print("→ Obteniendo entradas…")
        entries = yt_dlp_flat(url, cookies_file)
        if not entries:
            print("No se encontraron vídeos."); sys.exit(1)
        print(f"  {len(entries)} vídeos encontrados")

        creds = Credentials(
            token=None,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=client_id,
            client_secret=client_secret,
            scopes=SCOPES,
        )
        drive = build("drive", "v3", credentials=creds, cache_discovery=False)

        files = list_drive_files(drive, folder_id)
        existing = existing_video_ids(files)

        ok = fail = 0
        for e in entries:
            vid = e["id"]
            if vid in existing:
                print(f"⚠️ Ya existe {vid} — saltando.")
                continue
            print(f"→ Descargando {vid} ({e.get('title','')})…")
            try:
                mp3, info = download_mp3(vid, cookies_file, tmp_path)
                raw_title = info.get("title") or e.get("title") or vid
                artist_guess, title_clean = split_artist_title(raw_title)
                artist = info.get("artist") or info.get("uploader") or artist_guess
                album = info.get("album") or ""
                duration = int(info.get("duration") or 0)
                description = json.dumps({
                    "titulo": title_clean,
                    "artista": artist,
                    "album": album,
                    "duracion": duration,
                }, ensure_ascii=False)

                final_name = f"{safe_title(title_clean)} [{vid}].mp3"
                media = MediaFileUpload(str(mp3), mimetype="audio/mpeg", resumable=True)
                uploaded = drive.files().create(
                    body={"name": final_name, "parents": [folder_id], "description": description},
                    media_body=media,
                    fields="id, name, size",
                ).execute()
                print(f"  subido {final_name}")

                thumb = info.get("thumbnail")
                if thumb:
                    cover = download_cover(thumb, tmp_path)
                    if cover:
                        try:
                            cm = MediaFileUpload(str(cover), mimetype="image/jpeg", resumable=True)
                            drive.files().create(
                                body={
                                    "name": f"portada {uploaded['id']}.jpg",
                                    "parents": [folder_id],
                                    "appProperties": {"portada": uploaded["id"]},
                                },
                                media_body=cm,
                                fields="id",
                            ).execute()
                        except Exception as ce:
                            print(f"  cover upload failed: {ce}")

                existing.add(vid)
                ok += 1
            except Exception as ex:
                fail += 1
                print(f"  ❌ Error con {vid}: {ex}")

        if ok == 0 and fail > 0:
            print("❌ Todas fallaron"); sys.exit(1)
        print(f"✅ Listo. {ok} nuevas, {fail} fallidas")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as e:
        print(f"❌ yt-dlp falló: {e}"); sys.exit(1)
    except Exception as e:
        print(f"❌ Error: {e}"); sys.exit(1)
