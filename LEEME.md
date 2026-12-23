# Charla

Web de mensajes, llamadas y videollamadas con chats privados, fotos y videos.

## Probar en tu computadora
1. Instala Node.js 22.13 o más nuevo (nodejs.org).
2. En esta carpeta: `npm install` y luego `npm start`.
3. Abre http://localhost:3000. Para probar un chat, crea otra cuenta en una ventana de incógnito.

## Publicarla en internet
Necesita un hosting que ejecute Node con HTTPS (Render, Railway, un VPS).
- Comando de instalación: `npm install`. Comando de inicio: `npm start`.
- Cuentas, mensajes y fotos se guardan en la carpeta `data/`. Usa un disco persistente y define `DATA_DIR`
  con su ruta; sin disco, todo se borra al reiniciar (pasa en planes gratuitos).

## Límites de esta versión
- Las llamadas usan solo STUN. En algunas redes (datos móviles, oficinas) no conectan: hace falta un servidor TURN.
- No hay avisos cuando la web está cerrada.
- No hay cifrado de extremo a extremo: quien administra el servidor puede leer los datos.
- Cualquiera que tenga la dirección puede crear una cuenta y ver la lista de usuarios.
- Modo admin: se activa en Configuración con el valor de la variable `ADMIN_CODE`. Quien lo tenga ve todos los chats.
  La web lo avisa a los usuarios y guarda un registro de cada chat que se abre.
- No hay recuperación de contraseña, bloqueo de usuarios ni reportes.
