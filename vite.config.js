import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  if (command === 'build') {
    const env = loadEnv(mode, process.cwd(), 'VITE_');
    if (
      !env.VITE_SUPABASE_URL?.trim() ||
      !env.VITE_SUPABASE_ANON_KEY?.trim() ||
      env.VITE_SUPABASE_ANON_KEY.trim() === 'replace-with-supabase-publishable-key'
    ) {
      console.warn(
        '[Mediačný priestor] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY nie sú nastavené — zostavenie použije lokálny režim.',
      );
    }
  }
  return {
    base: './',
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
    },
  };
});
