import { useEffect, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import NumberFlow, { continuous } from '@number-flow/react';
import LightRays from './components/react-bits/LightRays';
import SplitText from './components/react-bits/SplitText';
import SpotlightCard from './components/react-bits/SpotlightCard';

const isTauriRuntime = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export default function App() {
  const [name, setName] = useState('LaricoApp');
  const [message, setMessage] = useState<string>(
    'Hello, World! Listo para ejecutar en Rust + Tauri 2 y Web.'
  );
  const [calls, setCalls] = useState(0);
  const [loading, setLoading] = useState(false);
  const [motionOK, setMotionOK] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setMotionOK(!media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  async function handleGreet(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    try {
      if (isTauriRuntime()) {
        const response = await invoke<string>('hello_world', { name });
        setMessage(response);
      } else {
        const clean = name.trim().slice(0, 64) || 'LaricoApp';
        setMessage(`Hello, ${clean}! Modo Web activo (larico.app).`);
      }
      setCalls((prev) => prev + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="larico-shell">
      <div className="larico-art" aria-hidden="true">
        {motionOK && (
          <LightRays
            raysOrigin="top-center"
            raysColor="#38bdf8"
            raysSpeed={0.9}
            lightSpread={0.75}
            rayLength={2.5}
            followMouse
            mouseInfluence={0.1}
          />
        )}
      </div>

      <div className="larico-stage">
        <SpotlightCard
          className="larico-card"
          spotlightColor="rgba(56, 189, 248, 0.25)"
          theme="dark"
        >
          <span className="larico-kicker">larico.app · Open Source</span>

          {motionOK ? (
            <SplitText
              text="LaricoApp"
              tag="h1"
              className="larico-title"
              delay={45}
              duration={1.0}
              splitType="chars"
              effect="rise"
              trigger="load"
              textAlign="left"
            />
          ) : (
            <h1 className="larico-title">LaricoApp</h1>
          )}

          <p className="larico-subtitle">
            Rust + Tauri 2 + React + TypeScript + Vite · macOS, Windows, Linux, Web, iOS y Android.
          </p>

          <form onSubmit={handleGreet} className="larico-form">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={64}
              placeholder="Tu nombre..."
              aria-label="Nombre para saludar desde Rust"
              className="larico-input"
            />
            <Button
              type="submit"
              disabled={loading}
              hoverScale={1.03}
              tapScale={0.96}
              className="larico-btn"
            >
              {loading ? 'Enviando...' : 'Hello Rust'}
            </Button>
          </form>

          <div role="status" className="larico-status">
            {message}
          </div>

          <div className="larico-metrics">
            <span>Invocaciones a Rust</span>
            <NumberFlow
              value={calls}
              plugins={[continuous]}
              className="larico-count"
            />
          </div>
        </SpotlightCard>
      </div>
    </main>
  );
}
