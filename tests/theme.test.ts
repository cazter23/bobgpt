import { describe, expect, it } from 'vitest';
import { CODE_FONTS, CODE_FONT_IDS, TEXT_FONTS, TEXT_FONT_IDS } from '../src/fonts';
import { COLOURS, STYLES } from '../src/settings';
import { applyAppearance, applyFonts, hueOf, swatchBackground } from '../src/theme';

const root = document.documentElement;
const colourCss = () => document.getElementById('colour-theme')?.textContent ?? '';

function darkSystem(dark: boolean) {
  window.matchMedia = ((q: string) => ({ matches: dark && q.includes('dark'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
}

describe('hueOf', () => {
  it('finds the hue of a colour', () => {
    expect(hueOf('#ff0000')).toBe(0);
    expect(hueOf('#00ff00')).toBe(120);
    expect(hueOf('#0000ff')).toBe(240);
  });

  it('gives greys and invalid input a fixed hue instead of failing', () => {
    expect(hueOf('#888888')).toBe(250);
    expect(hueOf('banana')).toBe(255);
  });
});

describe('applyAppearance', () => {
  it('sets the theme and text size on <html>', () => {
    applyAppearance('dark', 'large', 'default', '#7c5cff');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.getAttribute('data-size')).toBe('large');
  });

  it('sets the line spacing on <html>, and uses Normal when none is given', () => {
    applyAppearance('dark', 'medium', 'default', '#7c5cff', 'relaxed');
    expect(root.getAttribute('data-spacing')).toBe('relaxed');
    applyAppearance('dark', 'medium', 'default', '#7c5cff');
    expect(root.getAttribute('data-spacing')).toBe('normal');
  });

  it('sets the style on <html>, and falls back to Default for an unknown or omitted style', () => {
    for (const style of STYLES) {
      applyAppearance('dark', 'medium', 'default', '#7c5cff', 'normal', style);
      expect(root.getAttribute('data-style')).toBe(style);
    }
    applyAppearance('light', 'medium', 'default', '#7c5cff');
    expect(root.getAttribute('data-style')).toBe('default');
    applyAppearance('light', 'medium', 'default', '#7c5cff', 'normal', 'steampunk' as never);
    expect(root.getAttribute('data-style')).toBe('default');
  });

  it('"system" follows the computer', () => {
    darkSystem(true);
    applyAppearance('system', 'medium', 'default', '#7c5cff');
    expect(root.getAttribute('data-theme')).toBe('dark');
    darkSystem(false);
    applyAppearance('system', 'medium', 'default', '#7c5cff');
    expect(root.getAttribute('data-theme')).toBe('light');
  });

  it('uses the stylesheet’s own Twilight colours in dark mode (no generated rules)', () => {
    applyAppearance('dark', 'medium', 'ocean', '#7c5cff');
    expect(document.getElementById('colour-theme')).not.toBeNull();
    applyAppearance('dark', 'medium', 'default', '#7c5cff');
    expect(document.getElementById('colour-theme')).toBeNull();
  });

  it('writes normal and incognito colours for every colour choice, in light and dark', () => {
    for (const colour of COLOURS) {
      for (const theme of ['light', 'dark'] as const) {
        applyAppearance(theme, 'medium', colour, '#33aa55');
        const css = colourCss();
        if (colour === 'default' && theme === 'dark') continue; // the stylesheet's own
        expect(css, `${colour} ${theme}`).toContain('[data-incognito]');
        expect(css, `${colour} ${theme}`).toContain('--page-incognito');
        if (colour !== 'default') expect(css, `${colour} ${theme}`).toContain('--accent-1');
        expect(css).not.toMatch(/NaN|undefined/);
      }
    }
  });

  it('makes the custom colour follow the chosen hue', () => {
    applyAppearance('dark', 'medium', 'custom', '#ff0000');
    const red = colourCss();
    applyAppearance('dark', 'medium', 'custom', '#0000ff');
    expect(colourCss()).not.toBe(red);
    expect(red).toContain('hsl(0 ');
  });

  it('makes incognito darker than the normal page in dark mode', () => {
    applyAppearance('dark', 'medium', 'ocean', '#7c5cff');
    const lightness = (name: string) => Number(new RegExp(`${name}: linear-gradient\\(135deg, hsl\\(\\d+ \\d+% (\\d+)%`).exec(colourCss())?.[1]);
    expect(lightness('--page-incognito')).toBeLessThan(lightness('--page'));
  });

  describe('dark mode', () => {
    const others = COLOURS.filter((c) => c !== 'default');
    const firstStopLightness = (css: string, name: string) =>
      Number(new RegExp(`${name}: linear-gradient\\(135deg, hsl\\(\\d+ \\d+% ([\\d.]+)%`).exec(css)?.[1]);

    it('has a nearly black base, so the colour comes from the glows and does not go muddy', () => {
      for (const colour of others.filter((c) => c !== 'plain')) {
        applyAppearance('dark', 'medium', colour, '#33aa55');
        expect(firstStopLightness(colourCss(), '--page'), colour).toBeLessThanOrEqual(12);
      }
    });

    it('has clearly visible glows in the corners', () => {
      applyAppearance('dark', 'medium', 'ember', '#7c5cff');
      const alphas = [...colourCss().matchAll(/--blobs: [^;]*?\/ ([\d.]+)\)/g)].map((m) => Number(m[1]));
      expect(alphas.length).toBeGreaterThan(0);
      for (const a of alphas) expect(a).toBeGreaterThanOrEqual(0.25);
    });

    it("tints the text, dimmer text, borders and links with the colour, instead of using Twilight's lavender", () => {
      applyAppearance('dark', 'medium', 'ember', '#7c5cff'); // ember's hues are 5 (red) and 38 (amber)
      const css = colourCss();
      expect(css).toContain('--text: hsl(5 28% 94% / 1);');
      expect(css).toContain('--muted: hsl(5 16% 69% / 1);');
      expect(css).toContain('--border: hsl(5 30% 90% / 0.14);');
      expect(css).toContain('--hl-title: hsl(38 100% 76% / 1);');
    });

    it("keeps Graphite grey: grey text, and the stylesheet's own blue for links", () => {
      applyAppearance('dark', 'medium', 'graphite', '#7c5cff');
      const css = colourCss();
      expect(css).toContain('--text: hsl(250 0% 94% / 1);');
      expect(css).not.toContain('--hl-title');
    });

    it('also tints inside incognito chats, which stay darker than normal chats', () => {
      applyAppearance('dark', 'medium', 'ocean', '#7c5cff');
      const incognitoRule = colourCss().split(/\r?\n/).find((line) => line.includes('[data-incognito][data-theme]'))!;
      expect(incognitoRule).toContain('--text:');
      expect(firstStopLightness(colourCss(), '--page-incognito')).toBeLessThan(firstStopLightness(colourCss(), '--page'));
    });
  });

  describe('light mode', () => {
    it("does not change the stylesheet's text, link or border colours", () => {
      for (const colour of COLOURS) {
        applyAppearance('light', 'medium', colour, '#33aa55');
        const css = colourCss();
        expect(css, colour).not.toContain('--text:');
        expect(css, colour).not.toContain('--muted:');
        expect(css, colour).not.toContain('--border:');
        expect(css, colour).not.toContain('--hl-title:');
      }
    });
  });

  it('survives an unknown colour name', () => {
    expect(() => applyAppearance('light', 'medium', 'neon' as never, '#7c5cff')).not.toThrow();
  });

  it('updates <meta name="theme-color"> to match light, dark, colour and incognito', () => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    applyAppearance('dark', 'medium', 'default', '#7c5cff');
    expect(meta.content).toBe('#181432');

    applyAppearance('light', 'medium', 'default', '#7c5cff');
    expect(meta.content).toBe('#f7f5ff');

    applyAppearance('dark', 'medium', 'forest', '#7c5cff');
    const forestDark = meta.content;
    expect(forestDark).toMatch(/^#[0-9a-f]{6}$/);
    expect(forestDark).not.toBe('#181432');

    applyAppearance('dark', 'medium', 'forest', '#7c5cff', 'normal', 'default', true);
    expect(meta.content).toMatch(/^#[0-9a-f]{6}$/);
    expect(meta.content).not.toBe(forestDark);
  });
});

describe('swatchBackground', () => {
  it('gives a gradient for every colour', () => {
    for (const colour of COLOURS) expect(swatchBackground(colour, '#7c5cff')).toContain('linear-gradient');
  });
});

describe('fonts', () => {
  it('offers Comic Sans and the bundled monospace fonts as text fonts, and JetBrains Mono as a code font', () => {
    expect(TEXT_FONT_IDS).toContain('comic');
    expect(TEXT_FONT_IDS).toContain('geist');
    expect(TEXT_FONT_IDS).toContain('jetbrains');
    expect(TEXT_FONT_IDS).toContain('fira');
    expect(TEXT_FONT_IDS).toContain('source');
    expect(CODE_FONT_IDS).toContain('jetbrains');
  });

  it('has no repeated ids, and every font has a name and a fallback stack', () => {
    expect(new Set(TEXT_FONT_IDS).size).toBe(TEXT_FONTS.length);
    expect(new Set(CODE_FONT_IDS).size).toBe(CODE_FONTS.length);
    for (const f of [...TEXT_FONTS, ...CODE_FONTS]) {
      expect(f.label).toBeTruthy();
      expect(f.stack).toContain(',');
    }
  });

  it('applyFonts sets the font variables, and falls back to the first font for an unknown id', () => {
    applyFonts('lora', 'fira');
    expect(root.style.getPropertyValue('--font-ui')).toContain('Lora');
    expect(root.style.getPropertyValue('--font-mono')).toContain('Fira Code');
    applyFonts('nonsense' as never, 'nonsense' as never);
    expect(root.style.getPropertyValue('--font-ui')).toBe(TEXT_FONTS[0].stack);
    expect(root.style.getPropertyValue('--font-mono')).toBe(CODE_FONTS[0].stack);
  });

  it('Comic Sans uses the real font first and the bundled look-alike as a fallback', () => {
    const comic = TEXT_FONTS.find((f) => f.id === 'comic')!;
    expect(comic.stack.indexOf('Comic Sans MS')).toBeLessThan(comic.stack.indexOf('Comic Neue'));
  });
});

