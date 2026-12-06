export const tokens = {
  colorInk: "#1b2430",
  colorPaper: "#f4efe6",
  colorSidebar: "#ffffff",
  colorCanvas: "#ece6db",
  colorPrimary: "#9a4d14",
  colorDanger: "#8a1f1f",
  colorOk: "#1f5c45",
  fontSerif: '"Source Serif 4", Georgia, serif',
  fontSans: '"IBM Plex Sans", system-ui, sans-serif',
} as const;

export const cssVariables = `
:root {
  --color-ink: ${tokens.colorInk};
  --color-paper: ${tokens.colorPaper};
  --color-sidebar: ${tokens.colorSidebar};
  --color-canvas: ${tokens.colorCanvas};
  --color-primary: ${tokens.colorPrimary};
  --color-danger: ${tokens.colorDanger};
  --color-ok: ${tokens.colorOk};
  --color-sidebar-bg: var(--color-sidebar);
  --surface-canvas: var(--color-canvas);
  --surface-paper: var(--color-paper);
  --font-serif: ${tokens.fontSerif};
  --font-sans: ${tokens.fontSans};
}
`;

/**
 * Mission Control (Claude Design): paletas `navy` (padrão) e `petrol`.
 * Valores extraídos de design-reference/OrionMissionView.dc.html; os tokens originais acima não mudam.
 */
export const missionControlThemes = {
  navy: { bg: "#FAF8F5", surface: "#FFFFFF", soft: "#F1EEE9", line: "rgba(27,34,54,.08)", ink: "#1B2236", mut: "#6A7183", pri: "#25345A", acc: "#3F5FC4", tint: "#E9EEFB" },
  petrol: { bg: "#F7F5F0", surface: "#FFFFFF", soft: "#EEEBE3", line: "rgba(31,42,40,.08)", ink: "#1E2A29", mut: "#667371", pri: "#1F4A47", acc: "#2A7A72", tint: "#E2F0ED" },
} as const;

export type MissionControlTheme = keyof typeof missionControlThemes;

/** Variáveis CSS (`--mc-*`) para aplicar via `style` no contêiner do Mission Control. */
export function missionControlVars(theme: MissionControlTheme = "navy"): Record<string, string> {
  const t = missionControlThemes[theme];
  return {
    "--mc-bg": t.bg,
    "--mc-surface": t.surface,
    "--mc-soft": t.soft,
    "--mc-line": t.line,
    "--mc-ink": t.ink,
    "--mc-mut": t.mut,
    "--mc-pri": t.pri,
    "--mc-acc": t.acc,
    "--mc-tint": t.tint,
    "--mc-hi": "#B4532A",
    "--mc-hi-bg": "#FBEBE2",
    // Severidade (semântica fixa em todos os temas): crítico > atenção. Cor nunca é o único sinal.
    "--mc-crit": "#B42318",
    "--mc-crit-bg": "#FEF3F2",
    "--mc-crit-ink": "#7A271A",
    "--mc-warn": "#B54708",
    "--mc-warn-bg": "#FFFAEB",
    "--mc-warn-ink": "#7A2E0E",
    "--mc-sh1": "0 1px 2px rgba(20,28,48,.05)",
    "--mc-sh2": "0 1px 2px rgba(20,28,48,.04),0 6px 20px rgba(20,28,48,.05)",
  };
}
