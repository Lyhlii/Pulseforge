import assert from 'node:assert/strict'
import test from 'node:test'
import { artwork } from '../src/artwork.js'

const covers = Array.from({ length: 10 }, (_, index) => artwork(index))
const withoutScope = svg => svg.replaceAll(/pf-cover-\d+-/g, 'scope-')

test('ten distinct covers are reproducible apart from their SVG ids', () => {
  assert.equal(new Set(covers.map(withoutScope)).size, 10)
  for (const [index, svg] of covers.entries()) {
    assert.equal(withoutScope(svg), withoutScope(artwork(index)))
    assert.match(svg, /^<svg [^>]*viewBox="0 0 640 320"[^>]*>.*<\/svg>$/s)
    assert.doesNotMatch(svg, /NaN|Infinity|undefined/)
  }
  for (const invalid of [-1, 10, 0.5, '9', null, NaN, '<script>']) {
    assert.equal(withoutScope(artwork(invalid)), withoutScope(covers[0]))
  }
})

test('cards, thumbnails and repeated sleeves have isolated paint servers', () => {
  const documentIds = new Set()
  for (const svg of [...covers, ...covers.map((_, index) => artwork(index))]) {
    const localIds = new Set()
    for (const [, id] of svg.matchAll(/\sid="([^"]+)"/g)) {
      assert.ok(!documentIds.has(id), `Duplicate id ${id}`)
      documentIds.add(id)
      localIds.add(id)
    }
    const references = new Set(Array.from(svg.matchAll(/url\(#([^)]+)\)/g), match => match[1]))
    assert.ok(references.size > 0)
    assert.deepEqual(references, localIds)
  }
})

test('covers consist only of passive, local SVG primitives', () => {
  // This is a regression check for our own small SVG vocabulary, not a sanitizer.
  const allowed = /^(svg|defs|linearGradient|radialGradient|stop|g|circle|ellipse|rect|path)$/
  for (const svg of covers) {
    const stack = []
    const remainder = svg.replace(/<(\/?)(\w+)((?: [\w-]+="[^"<>]*")*)(\/?)>/g,
      (tag, closing, name, attrs, selfClosing) => {
        assert.match(name, allowed)
        if (closing) assert.equal(stack.pop(), name)
        else if (!selfClosing) stack.push(name)
        assert.doesNotMatch(attrs, /\s(?:on\w+|href|src|style|filter|cursor)="/i)
        const values = attrs.replace(' xmlns="http://www.w3.org/2000/svg"', '')
          .replaceAll(/url\(#[\w-]+\)/g, '')
        assert.doesNotMatch(values, /:|\/\/|url\s*\(|&|\\|@import/i)
        return ''
      })
    assert.equal(remainder.trim(), '')
    assert.equal(stack.length, 0)
  }
})
