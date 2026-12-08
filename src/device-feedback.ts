import { useEffect, useState } from "react";
import { readDevicePreference, writeDevicePreference } from "./WorkspaceNavigation";

const options = {
  theme: ["system", "light", "dark"],
  lettering: ["normal", "large"],
  density: ["standard", "compact"],
  motion: ["standard", "minimal", "enhanced"],
  celebration: ["on", "off"],
  sound: ["off", "on"],
} as const;

type Preference = keyof typeof options;
type Preferences = Record<Preference, string>;

function readPreference(key: Preference) {
  const saved = readDevicePreference(key);
  const values: readonly string[] = options[key];
  return saved && values.includes(saved) ? saved : values[0];
}

let audio: AudioContext | undefined;
function unlockSound() {
  if (!window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
  } catch { /* Audio availability depends on the browser. */ }
}

export function playActionSound() {
  if (document.documentElement.dataset.sound !== "on" || audio?.state !== "running") return;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = 660;
  tone.connect(volume).connect(audio.destination);
  const start = audio.currentTime;
  volume.gain.setValueAtTime(0.06, start);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.13);
  tone.start(start);
  tone.stop(start + 0.13);
}

export function useDevicePreferences() {
  const [preferences, setPreferences] = useState<Preferences>(() => ({
    theme: readPreference("theme"),
    lettering: readPreference("lettering"),
    density: readPreference("density"),
    motion: readPreference("motion"),
    celebration: readPreference("celebration"),
    sound: readPreference("sound"),
  }));

  useEffect(() => {
    const { theme, ...attributes } = preferences;
    const { dataset } = document.documentElement;
    if (theme === "system") delete dataset.theme;
    else dataset.theme = theme;
    Object.assign(dataset, attributes);
  }, [preferences]);

  useEffect(() => {
    if (preferences.sound !== "on") return;
    window.addEventListener("click", unlockSound, true);
    return () => window.removeEventListener("click", unlockSound, true);
  }, [preferences.sound]);

  return {
    preferences,
    change(key: Preference, value: string) {
      if (key === "sound" && value === "on") unlockSound();
      writeDevicePreference(key, value);
      setPreferences(current => ({ ...current, [key]: value }));
    },
  };
}
