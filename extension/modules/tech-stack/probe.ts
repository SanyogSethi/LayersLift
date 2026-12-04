export interface GlobalProbeSpec {
  key: string;
  versionPath?: string;
}

export interface TechProbeConfig {
  globals: GlobalProbeSpec[];
  domPropPrefixes: string[];
  domSelectors: string[];
}

export interface RawGlobalMatch {
  key: string;
  version?: string;
}

export interface RawDomPropMatch {
  prefix: string;
  nodeHint: string;
}

export interface RawMetaTag {
  name: string;
  content: string;
}

export interface RawTechProbeResult {
  globals: RawGlobalMatch[];
  domProps: RawDomPropMatch[];
  domSelectors: string[];
  metaTags: RawMetaTag[];
  scriptUrls: string[];
}

/**
 * Executed in the active tab's MAIN world via the core main-world execution helper.
 * Must remain 100% self-contained with zero imports or closure references.
 */
export function collectPageSignalsInMainWorld(config: TechProbeConfig): RawTechProbeResult {
  const globals: RawGlobalMatch[] = [];
  const win = window as unknown as Record<string, unknown>;

  for (const spec of config.globals) {
    try {
      const value = win[spec.key];
      if (value !== undefined && value !== null) {
        let version: string | undefined;
        if (spec.versionPath && (typeof value === 'object' || typeof value === 'function')) {
          const parts = spec.versionPath.split('.');
          let cur: unknown = value;
          for (const part of parts) {
            if (cur && (typeof cur === 'object' || typeof cur === 'function')) {
              cur = (cur as Record<string, unknown>)[part];
            } else {
              cur = undefined;
              break;
            }
          }
          if (typeof cur === 'string' && cur.trim().length > 0) {
            version = cur.trim().slice(0, 40);
          }
        }
        globals.push(version ? { key: spec.key, version } : { key: spec.key });
      }
    } catch {
      // Ignore getters that throw
    }
  }

  const domProps: RawDomPropMatch[] = [];
  const foundPrefixes = new Set<string>();
  const targetPrefixes = config.domPropPrefixes;
  if (targetPrefixes.length > 0) {
    const candidates: Element[] = [];
    const seen = new Set<Element>();
    const addCandidate = (el: Element | null) => {
      if (el && !seen.has(el) && candidates.length < 160) {
        seen.add(el);
        candidates.push(el);
      }
    };

    for (const sel of ['#root', '#app', '#__next', '#__nuxt', '#___gatsby', 'main', 'body']) {
      try {
        addCandidate(document.querySelector(sel));
      } catch {
        // Ignore invalid selector
      }
    }

    try {
      const descendants = document.body.querySelectorAll('*');
      for (let i = 0; i < descendants.length && candidates.length < 160; i += 1) {
        addCandidate(descendants.item(i));
      }
    } catch {
      // Ignore DOM traversal errors
    }

    for (const el of candidates) {
      if (foundPrefixes.size >= targetPrefixes.length) {
        break;
      }
      let keys: string[];
      try {
        keys = Object.getOwnPropertyNames(el).slice(0, 80);
      } catch {
        keys = [];
      }
      for (const k of keys) {
        for (const prefix of targetPrefixes) {
          if (!foundPrefixes.has(prefix) && k.startsWith(prefix)) {
            foundPrefixes.add(prefix);
            const tag = el.tagName ? el.tagName.toLowerCase() : 'el';
            const idPart =
              typeof el.id === 'string' && el.id.trim().length > 0
                ? `#${el.id.trim().slice(0, 40)}`
                : '';
            domProps.push({ prefix, nodeHint: `${tag}${idPart}` });
          }
        }
      }
    }
  }

  const domSelectors: string[] = [];
  for (const sel of config.domSelectors) {
    try {
      if (document.querySelector(sel) !== null) {
        domSelectors.push(sel);
      }
    } catch {
      // Ignore unsupported selectors
    }
  }

  const metaTags: RawMetaTag[] = [];
  try {
    const metas = Array.from(document.querySelectorAll('meta[name], meta[property]')).slice(0, 60);
    for (const m of metas) {
      const key = (m.getAttribute('name') || m.getAttribute('property') || '').trim().slice(0, 64);
      const content = (m.getAttribute('content') || '').trim().slice(0, 160);
      if (key) {
        metaTags.push({ name: key, content });
      }
    }
  } catch {
    // Ignore meta query errors
  }

  const scriptUrls: string[] = [];
  try {
    const scripts = Array.from(document.querySelectorAll('script[src]')).slice(0, 120);
    for (const s of scripts) {
      const src = (s.getAttribute('src') || '').trim();
      if (src && !src.startsWith('data:')) {
        scriptUrls.push(src.slice(0, 220));
      }
    }
  } catch {
    // Ignore script query errors
  }

  return {
    globals,
    domProps,
    domSelectors,
    metaTags,
    scriptUrls,
  };
}
