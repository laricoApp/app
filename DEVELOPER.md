# LaricoApp — Comandos de Desarrollo

Guía rápida de comandos para desarrollo local, compilación por plataforma, sincronización móvil y deploy web de **LaricoApp** (`larico.app`).

## 1. Instalación

```sh
pnpm install
```

## 2. Web (React + TypeScript + Vite)

```sh
# Servidor de desarrollo web (http://localhost:1420)
pnpm dev

# Verificación de tipos y build de producción (genera dist/)
pnpm build

# Previsualizar el build de producción
pnpm preview
```

## 3. Escritorio — Desarrollo y Tests (Rust + Tauri 2)

```sh
# Iniciar app nativa en modo desarrollo
pnpm tauri dev

# Pruebas unitarias y chequeo de Rust
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

## 4. Generar App de Escritorio (macOS, Windows, Linux)

```sh
# Build para la plataforma actual
pnpm tauri build

# macOS (.app / .dmg) — Universal (Apple Silicon + Intel)
pnpm tauri build --target universal-apple-darwin
# o específico: aarch64-apple-darwin / x86_64-apple-darwin

# Windows (.msi / .exe) — ejecutar en Windows
pnpm tauri build --target x86_64-pc-windows-msvc

# Linux (.AppImage / .deb / .rpm) — ejecutar en Linux
pnpm tauri build --target x86_64-unknown-linux-gnu
```

## 5. Móvil — Sincronización y Build (CapacitorJS: iOS / Android)

```sh
# Agregar plataformas por primera vez
pnpm add @capacitor/ios @capacitor/android
pnpm cap add ios
pnpm cap add android

# Compilar frontend (dist/) y sincronizar con iOS / Android
pnpm cap:sync

# Ejecutar en desarrollo en simulador o dispositivo
pnpm cap run ios
pnpm cap run android

# Generar app para iOS (.ipa desde Xcode o CLI)
pnpm cap:sync
pnpm cap open ios
# o por CLI:
pnpm cap build ios

# Generar app para Android (.apk / .aab)
pnpm cap:sync
pnpm cap open android
# o por CLI (Gradle):
cd android && ./gradlew assembleRelease   # APK
cd android && ./gradlew bundleRelease     # AAB (Google Play)
```

*(Opcional si se compila móvil directamente con Tauri 2: `pnpm tauri ios init` / `pnpm tauri ios build` y `pnpm tauri android init` / `pnpm tauri android build`.)*

## 6. Deploy Web (Vercel — https://larico.app)

```sh
# Deploy de preview
vercel

# Deploy a producción
vercel --prod
```

## 7. Release Completo (Todas las plataformas)

```sh
# 1. Validar tests de Rust, build Web, sincronizar Capacitor y compilar macOS + deploy Web
cargo test --manifest-path src-tauri/Cargo.toml && pnpm cap:sync && pnpm tauri build --target universal-apple-darwin && vercel --prod

# 2. Crear tag y publicar Release en GitHub (para disparar builds multiplataforma en CI: macOS, Windows, Linux, iOS, Android)
git tag v0.1.0 && git push origin v0.1.0

# 3. (Opcional) Crear release manual con GitHub CLI adjuntando binarios locales
gh release create v0.1.0 --title "LaricoApp v0.1.0" --generate-notes
```

