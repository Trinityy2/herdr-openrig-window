// The footer's colours: a tint, and each AI provider's own.

// A colour at an alpha: the theme's colours are #rrggbb.
export const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color ?? "") ? color + Math.round(alpha * 255).toString(16).padStart(2, "0") : color);

export const HUES = { claude: "#d97757", codex: "#89b4fa", openrouter: "#8b8ef5" };
