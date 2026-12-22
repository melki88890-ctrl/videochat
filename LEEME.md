# Videochat aleatorio

## Probarlo
1. Instala Node.js (18 o más).
2. En esta carpeta: `npm install` y luego `npm start`.
3. Abre http://localhost:3000 en dos pestañas.

## Publicarlo
- Necesitas HTTPS (si no, el navegador bloquea la cámara). Render o Railway lo incluyen.
- Añade un servidor TURN (coturn, Metered, Twilio) en `config.iceServers`; sin él, parte de los usuarios no logrará conectarse.
- El código ya lee la IP real en Render. Si usas otro proveedor, cambia la función `ip()` en `server.js`, o un bloqueo podría afectar a todos.

## Antes de abrirlo al público
La casilla de 18+ no verifica nada. Este tipo de sitio atrae desnudos y depredadores de menores, así que hace falta:
- verificación de edad real,
- moderación automática de video y revisión humana de reportes,
- reportes y bloqueos guardados en una base de datos,
- términos de uso, privacidad y un canal para denunciar ante las autoridades.
