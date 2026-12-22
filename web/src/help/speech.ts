import { useEffect, useState } from 'react';

const can = typeof window !== 'undefined' && 'speechSynthesis' in window;

/** Lê em voz alta com a voz do próprio aparelho; uma leitura por vez. */
export function useSpeech(text: string) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => { if (can) speechSynthesis.cancel(); }, []);
  const toggle = () => {
    speechSynthesis.cancel();
    if (speaking) return setSpeaking(false);
    const voice = new SpeechSynthesisUtterance(text);
    voice.lang = 'pt-BR';
    voice.rate = 0.95;
    voice.onend = voice.onerror = () => setSpeaking(false);
    setSpeaking(true);
    speechSynthesis.speak(voice);
  };
  return { can, speaking, toggle };
}
