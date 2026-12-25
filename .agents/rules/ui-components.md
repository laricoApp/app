---
trigger: always_on
---

# Regla de Componentes UI y Estilos — LaricoApp

- **Stack principal:** Rust + Tauri 2 + React + TypeScript + Vite (`LaricoApp`, `https://larico.app`, multiplataforma: macOS, Windows, Linux, Web, iOS, Android; Open Source).
- **Uso obligatorio de skills antes de crear UI:**
  1. **React Bits (`react-bits`):** Consultar `.agents/skills/react-bits/SKILL.md` para fondos WebGL/shaders, textos animados, tarjetas interactivas, navegación, loaders y controles.
  2. **Animate UI (`animate-ui`):** Consultar `.agents/skills/animate-ui/SKILL.md` y `.agents/skills/animate-ui/references/catalog.md` para primitivas animadas (Radix/Base UI/React Aria), botones, textos, efectos, fondos e iconos.
  3. **NumberFlow (`number-flow`):** Consultar `.agents/skills/number-flow/SKILL.md` siempre que se muestren valores numéricos dinámicos (precios, contadores, porcentajes, métricas, KPIs).
- Antes de escribir animaciones o componentes visuales desde cero, verificar primero si existe un componente equivalente en los catálogos de `react-bits` o `animate-ui`.
