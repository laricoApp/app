---
trigger: always_on
---

# Regla de Componentes UI y Estilos — LaricoApp

- **Stack principal:** Rust + Tauri 2 + React + TypeScript + Vite (`LaricoApp`, `https://larico.app`, multiplataforma: macOS, Windows, Linux, Web, iOS, Android; Open Source).
- **Uso obligatorio de skills antes de crear UI:**
  1. **React Bits (`react-bits`):** Consultar `.agents/skills/react-bits/SKILL.md` y `.agents/skills/react-bits/references/catalog.md` para fondos WebGL/shaders, textos animados, tarjetas interactivas, navegación, loaders y controles.
  2. **Animate UI (`animate-ui`):** Consultar `.agents/skills/animate-ui/SKILL.md` y `.agents/skills/animate-ui/references/catalog.md` para primitivas animadas (Radix/Base UI/React Aria), botones, textos, efectos, fondos e iconos.
  3. **NumberFlow (`number-flow`):** Consultar `.agents/skills/number-flow/SKILL.md` siempre que se muestren valores numéricos dinámicos (precios, contadores, porcentajes, métricas, KPIs).
- Antes de escribir animaciones o componentes visuales desde cero, verificar primero si existe un componente equivalente en los catálogos de `react-bits` o `animate-ui`.

## Color Scheme Oficial (`[data-theme="light"]` / `[data-theme="dark"]`)

Todos los componentes y estilos deben respetar estas variables CSS definidas en `src/index.css` (sin usar Tailwind CSS):

- **Marca y acentos:** `--color-primary` (`#5B50D6`), `--color-primary-hover` (`#4D43C4`), `--color-accent` (`#8178F2`), `--color-cyan` (`#16B8D4`), `--color-violet` (`#A855F7`)
- **Estados:** `--color-success` (`#16A37A`), `--color-warning` (`#E5A12A`), `--color-error` (`#E05262`)
- **Light (`[data-theme="light"]`):** `--color-background` (`#F7F8FC`), `--color-surface` (`#FFFFFF`), `--color-surface-2` (`#EEF0F7`), `--color-text` (`#17182B`), `--color-text-secondary` (`#697085`), `--color-border` (`#E3E6EF`)
- **Dark (`[data-theme="dark"]`):** `--color-background` (`#171C2B`), `--color-surface` (`#20283A`), `--color-surface-2` (`#293449`), `--color-text` (`#F1F2FA`), `--color-text-secondary` (`#ADB7CA`), `--color-border` (`#38445A`)
