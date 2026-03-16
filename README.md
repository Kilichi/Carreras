# Carrera de Escritura (LAN)

Sistema de carreras de escritura con frases en español, pensado para jugar **localmente** con tu clase en la misma red (Wi‑Fi/LAN). Usa **Socket.IO** para sincronizar sala, inicio y progreso.

## Requisitos

- Node.js 18+ (recomendado)

## Instalar y ejecutar

En Windows (PowerShell) dentro de esta carpeta:

```bash
npm install
npm start
```

Abre en el PC anfitrión:

- `http://localhost:3000`

Para que otros se unan desde la misma red, deben abrir la IP del anfitrión:

- `http://TU_IP_LOCAL:3000`

### Cómo saber tu IP local

En PowerShell:

```bash
ipconfig
```

Busca la línea **IPv4 Address** (por ejemplo `192.168.1.50`) y usa `http://192.168.1.50:3000`.

## Cómo jugar

- **Anfitrión**: pone su nombre → **Crear sala** → comparte el **código**.
- **Jugadores**: ponen su nombre → escriben el **código** → **Unirme**.
- El anfitrión pulsa **Iniciar carrera** y todos empiezan sincronizados (con cuenta atrás).
- Al terminar, verás **WPM**, **precisión**, **fallos** y **tiempo**. En el marcador se muestran los resultados.

## Personalizar frases

Edita `phrases/es.json` (debe ser un array JSON de strings).

