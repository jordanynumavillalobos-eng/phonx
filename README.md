# PHØNX

## Agregar canciones o videos
1. Copia el archivo (`.mp3`, `.ogg`, `.m4a`, `.wav`, `.mp4`, `.webm`) a `songs/`.
2. Edita `songs.json` (reemplaza los ejemplos):

```json
{ "songs": [
  { "title": "Mi tema", "artist": "Artista", "file": "songs/mi-tema.mp4",
    "bpm": 140, "duration": "2:30", "difficulty": "drift", "added": "2026-12-31" }
] }
```

- `file` distingue mayúsculas y minúsculas en GitHub Pages.
- `difficulty`: `chill`, `street` o `drift`. `bpm` y `duration` solo se muestran en la lista; el juego analiza el audio por su cuenta.
- `added` (AAAA-MM-DD) ordena «Recientes». `type` es opcional.

## Publicar en GitHub Pages
1. Crea un repositorio y sube **el contenido** de `phonx/` (con `index.html` en la raíz).
2. En *Settings → Pages*, elige *Deploy from a branch*, rama `main`, carpeta `/ (root)`.
3. Espera un par de minutos y abre la dirección que muestra esa página.

Límites: GitHub no acepta archivos de más de 100 MB (25 MB si se suben desde el navegador) y Pages no sirve archivos de Git LFS.
Lo que publiques queda a la vista de cualquiera: sube solo música y videos que tengas permiso para distribuir.

## Probar en tu equipo
`python -m http.server` dentro de `phonx/` y abre http://localhost:8000. Con doble clic también funciona, pero la Biblioteca muestra la lista de ejemplo.
