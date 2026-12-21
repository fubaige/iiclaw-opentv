import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';

const scope = '[data-od-product="opentv"]';
const parser = selectorParser();
const outsideSlots = parser.astSync(':where(:not([data-od-header-slot], [data-od-header-slot] *))').first.first;

function isRoot(node) {
  if (node.type === 'tag') return /^(html|body)$/i.test(node.value);
  if (node.type === 'pseudo') return /^:(root|host)$/i.test(node.value);
  return node.type === 'id' && node.value === 'root';
}

// Require a positive component or utility anchor. A tag with a pseudo-class,
// an element chain and :not(.foo) are all still element defaults.
function hasAnchor(selector) {
  return selector.nodes.some(node => {
    if (node.type === 'class' || node.type === 'id') return true;
    if (node.type === 'attribute') return node.attribute.startsWith('data-');
    return node.type === 'pseudo' && [':is', ':where', ':has'].includes(node.value) &&
      node.nodes.length > 0 && node.nodes.every(hasAnchor);
  });
}

function scopeSelectors(rule) {
  const scoped = new Set();
  const selectors = parser.astSync(rule.selector);
  selectors.walkComments(comment => { comment.remove(); });
  for (const selector of selectors.nodes) {
    const first = selector.first;
    if (!first || first.type === 'combinator') throw rule.error('Expected an absolute selector');
    const root = isRoot(first);
    selector.walk(node => {
      if (node.type === 'nesting') throw rule.error('Flatten nested selectors before scoping mounted CSS');
      if (node !== first && isRoot(node)) throw rule.error('Unsupported nested document root');
    });
    if (root) {
      first.remove();
      if (!selector.first) {
        scoped.add(scope);
        continue;
      }
      // The entry mirrors the shell theme on its immediate child.
      if (selector.first.type === 'attribute' && selector.first.attribute === 'data-theme' &&
          selector.first.operator === '=' && ['dark', 'light'].includes(selector.first.value)) {
        selector.prepend(selectorParser.combinator({ value: '>', spaces: { after: ' ' } }));
      }
      if (selector.first.type !== 'combinator') throw rule.error('Unsupported document root modifier');
      if (![' ', '>'].includes(selector.first.value)) throw rule.error('A mounted root cannot target its siblings');
    }

    if (!hasAnchor(selector)) continue;

    // Guard the subject, including descendants of a host slot. Pseudo-elements
    // must follow the guard, including the legacy :before and :after syntax.
    const pseudo = selector.nodes.find(node => node.type === 'pseudo' &&
      /^(::|:(before|after|first-letter|first-line)$)/i.test(node.value));
    if (pseudo) selector.insertBefore(pseudo, outsideSlots.clone());
    else selector.append(outsideSlots.clone());
    scoped.add(scope + ' ' + selector.toString().trim());
  }
  if (!scoped.size) return rule.remove();
  rule.selector = [...scoped].join(', ');
}

// The shell supplies preflight and --od-* tokens, but no OpenDesign UI utilities.
// Keep only the library's local theme aliases, component base and utilities.
function addUiStyles(root, result) {
  const file = createRequire(import.meta.url).resolve('open-design-ui/styles.css');
  result.messages.push({ type: 'dependency', plugin: 'opentv-mounted-css', file });
  const ui = postcss.parse(readFileSync(file, 'utf8'), { from: file });
  const layers = ui.nodes.filter(node => node.type === 'atrule' && node.name === 'layer' &&
    ['theme', 'base', 'utilities'].includes(node.params) && node.nodes);
  if (layers.length !== 3) throw root.error('Expected OpenDesign UI theme, base and utilities');
  for (const layer of layers) layer.params = '';
  const registrations = ui.nodes.filter(node => node.type === 'atrule' && node.name === 'property');
  root.prepend(...layers, ...registrations);
  // The mounted entry inserts a theme root, then a viewport followed by a portal container.
  root.append(postcss.parse(`
    :root {
      --otv-compact-gap: calc(var(--od-space-6) / 2);
      --otv-body-size: var(--od-text-body);
      --otv-brand-primary: var(--od-brand);
    }
    :is(:has(> [data-opentv-portals]), :has(+ [data-opentv-portals])) {
      width: 100%; height: 100%; min-height: 0;
    }
  `, { from: file }));
}

const fallbacks = {
  '--od-card': '--od-panel',
  '--od-info': '--od-accent',
  '--od-danger-ink': '--od-danger',
  '--od-link': '--od-accent',
  '--od-border-faint': '--od-border',
  '--od-brand-foreground': '--od-on-brand',
};

const mountedCss = {
  postcssPlugin: 'opentv-mounted-css',
  Once(root, { result }) {
    if (root.source?.input.file?.replaceAll('\\', '/').endsWith('/web/src/styles/tokens.css')) {
      addUiStyles(root, result);
    }
    const properties = new Map();
    root.walkAtRules(at => {
      switch (at.name.toLowerCase()) {
        case 'font-face':
        case 'keyframes':
        case '-webkit-keyframes':
          at.remove();
          break;
        case 'property': {
          const name = at.params;
          if (!/^--[\w-]+$/.test(name) || /^--(?:od|motion)-/.test(name)) {
            throw at.error('Invalid product property name');
          }
          at.params = name.startsWith('--opentv-') ? name : '--opentv-' + name.slice(2);
          properties.set(name, at.params);
          at.walkDecls(/^inherits$/i, decl => { decl.remove(); });
          at.append({ prop: 'inherits', value: 'false' });
          break;
        }
        case 'layer':
          if (!at.nodes) throw at.error('Layer ordering belongs to the shell');
          if (at.params === 'properties') at.remove();
          else at.params = '';
          break;
        case 'media':
        case 'container':
        case 'supports':
          break;
        default:
          throw at.error('Unsupported at-rule in mounted CSS');
      }
    });
    root.walkRules(rule => {
      for (let parent = rule.parent; parent; parent = parent.parent) {
        if (parent.type === 'rule') throw rule.error('Flatten nested selectors before scoping mounted CSS');
      }
      scopeSelectors(rule);
    });
    root.walkAtRules('layer', layer => { if (!layer.nodes.length) layer.remove(); });
    root.walkDecls(decl => {
      if (/^--(?:od|motion)-/.test(decl.prop)) throw decl.error('Shell tokens are read-only');
      if (/^(?:--animate-|(?:-webkit-)?animation(?:-|$))/i.test(decl.prop)) {
        decl.remove();
        return;
      }
      decl.prop = properties.get(decl.prop) ?? decl.prop;
      decl.value = decl.value.replace(/(var\(\s*)(--[\w-]+)/gi,
        (_, start, name) => start + (properties.get(name) ?? name));
      if (/^transition(?:-property)?$/.test(decl.prop)) {
        decl.value = decl.value.replace(/--[\w-]+/g, name => properties.get(name) ?? name);
      }
      decl.value = decl.value.replace(/var\((--od-[\w-]+)\)/g, (value, token) => {
        if (token === '--od-space-22') return 'var(--od-space-22, calc(var(--od-space-20) + var(--od-space-2)))';
        return fallbacks[token] ? `var(${token}, var(${fallbacks[token]}))` : value;
      });
    });
  },
};

export default { plugins: [mountedCss] };
