# TaskFlow UI

Repositorio comparativo de tres corrientes visuales para la interfaz TaskFlow:

- **Flat**
- **Neumorfismo**
- **Glasmorfismo**

## Estructura

- `pages/` contiene las variantes visuales.
- `styles/` contiene el CSS separado por variante.
- `docs/` contiene el informe comparativo con métricas.
- `scripts/` contiene el benchmark automatizado con Lighthouse y Puppeteer.

## Demo local

1. Abre la raíz del proyecto en Visual Studio Code.
2. Ejecuta un servidor local desde la raíz.
3. Abre `index.html` o visita `http://127.0.0.1:8000`.

Ejemplo:

```bash
python -m http.server 8000 --bind 127.0.0.1
```

## Navegación

- `pages/estilo-1-flat.html`
- `pages/estilo-2-neumorfismo.html`
- `pages/estilo-3-glasmorfismo.html`
- `docs/design-system-comparativo.html`

## Métricas

Los resultados reales del benchmark se guardan en `metrics-real.json`.
