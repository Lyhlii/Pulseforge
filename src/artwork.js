// Self-contained vector sleeves. A card and its library thumbnail may coexist,
// so the paint servers must not reuse ids, even for the same recording.
let instance = 0

const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join('')
const { sin, cos, PI, round } = Math
const path = (d, fill, opacity = 1) => `<path d="${d}" fill="${fill}" opacity="${opacity}"/>`
const line = (d, stroke, width = 1, opacity = 1) =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" opacity="${opacity}"/>`
const rect = (x, y, width, height, fill, opacity = 1) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}" opacity="${opacity}"/>`
const oval = (cx, cy, rx, ry, fill, opacity = 1) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" opacity="${opacity}"/>`
const disc = (x, y, r, color, opacity) => oval(x, y, r, r, color, opacity)

/** Returns decorative inline SVG. No project data is interpolated into markup. */
export function artwork(index = 0) {
  const scene = Number.isInteger(index) && index >= 0 && index < covers.length ? index : 0
  const scope = `pf-cover-${++instance}-`
  const defs = []
  let state = 813 + scene
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const int = n => Math.floor(rand() * n)

  function gradient(colors, direction = 'vertical') {
    const id = scope + defs.length
    const stops = colors.map((stop, i) => {
      const [color, opacity = 1] = Array.isArray(stop) ? stop : [stop]
      return `<stop offset="${i / (colors.length - 1)}" stop-color="${color}" stop-opacity="${opacity}"/>`
    }).join('')
    if (direction === 'radial') {
      defs.push(`<radialGradient id="${id}">${stops}</radialGradient>`)
    } else {
      const end = direction === 'horizontal' ? 'x2="1" y2="0"' : 'x2="0" y2="1"'
      defs.push(`<linearGradient id="${id}" ${end}>${stops}</linearGradient>`)
    }
    return `url(#${id})`
  }
  const sky = (...colors) => rect(0, 0, 640, 320, gradient(colors))
  const glow = (x, y, w, h, color, opacity = 1) =>
    oval(x, y, w, h, gradient([color, [color, 0]], 'radial'), opacity)

  function stars(height = 150) {
    return repeat(3, i => line(repeat(36 - i * 10, () =>
      `M${int(640)} ${int(height)}h1`), '#fff9fa', 1 + i * 0.6, 0.35 + i * 0.25)) +
      path(repeat(5, () =>
        `M${30 + int(590)} ${int(height)}l1 5 4 1-4 1-1 5-1-5-4-1 4-1Z`), '#faf5ff', 0.82)
  }

  // Broken strokes spread towards the viewer to suggest a reflection on water.
  function reflection(x, y, width, height, color) {
    return repeat(3, band => line(repeat(32, () => {
      const t = rand()
      const left = round(x + (rand() - 0.5) * width * (0.32 + t) - 6)
      return `M${left} ${round(y + t * height)}h${int(23) + 3}`
    }), color, band + 1, 0.65 - band * 0.19))
  }

  const body = covers[scene]({ rand, int, gradient, sky, glow, stars, reflection })
  const shade = gradient([['#050914', 0.93], ['#080b18', 0.73], ['#090a13', 0.23], ['#060911', 0]], 'horizontal')
  // Keep the boat and the train's cab in the frame on portrait sleeves.
  const align = [tideLetter, nightTrain].includes(covers[scene]) ? 'xMaxYMid' : 'xMidYMid'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 640 320" preserveAspectRatio="${align} slice" aria-hidden="true" focusable="false"><defs>${defs.join('')}</defs>${body}${rect(0, 0, 510, 320, shade)}</svg>`
}

function synthwave({ gradient, sky, glow, stars, reflection }) {
  const sun = gradient(['#fffab4', '#ffcf58', '#ff804c', '#ff4384'])
  const hot = gradient(['#7032d0', '#f952c0', '#ff9c6e', '#e336de'], 'horizontal')
  const cold = gradient(['#162858', '#6276ff', '#00e5ff', '#5b58ff'], 'horizontal')
  const water = gradient(['#ff8b89', '#a653be', '#36248f', '#141541', '#070e29'])
  // Draw only the lit bands of the sun. Using one compound path preserves
  // a continuous gradient without adding a mask, filter or raster texture.
  const radius = 85
  const extent = y => round(Math.sqrt(radius ** 2 - (132 - y) ** 2) * 100) / 100
  const solar = path(repeat(8, i => {
    const top = i ? 98 + (i - 1) * 16 + i + 1 : 47
    const bottom = 98 + i * 16
    const a = extent(top)
    const b = extent(bottom)
    return `M${449 - a} ${top}H${449 + a}A85 85 0 0 1 ${449 + b} ${bottom}H${449 - b}A85 85 0 0 1 ${449 - a} ${top}Z`
  }), sun)

  function ridge(contour, body, ink, step, count) {
    const coast = path(`${contour}V330H-10Z`, body)
    const lines = repeat(count, i => {
      const y = round(i * step + i * i * 0.14)
      return `<g transform="translate(0 ${y})">${line(contour, ink, i ? 1.65 : 3.2, 1 - i / count)}</g>`
    })
    return coast + lines
  }
  return sky('#101239', '#542680', '#f46b99', '#561c7a') +
    stars(148) + glow(448, 157, 250, 188, '#ff445b', 0.87) +
    glow(447, 110, 150, 117, '#ff9d50', 0.77) +
    disc(449, 132, 85, '#a91e67', 0.78) + solar +
    path('M0 174L93 127L158 147L208 111L227 122L240 116L265 139L293 128L341 166L364 158L386 170L418 186L459 191L506 170L532 153L558 157L623 100L640 98V229H0Z', '#682983', 0.77) +
    path('M0 128L232 188L291 154L333 169L382 190L409 183L450 199L521 182L543 170L562 178L611 148L640 127V224H0Z', '#42247d') +
    rect(0, 203, 640, 120, water) + glow(452, 214, 131, 80, '#ff5471', 0.95) +
    reflection(450, 203, 118, 79, '#ffd999') +
    line('M274 204H610M372 209H478M401 215H521M385 222H479M432 230H568', '#ffe6ad', 1.8, 0.7) +
    ridge('M-10 129C136 72 149 195 248 150S314 204 400 231S542 148 650 104', '#31145f', hot, 3.5, 14) +
    ridge('M-10 105C82 118 121 248 246 196S353 224 442 260S555 199 650 157', '#180f49', hot, 5, 15) +
    ridge('M-10 208C165 265 271 186 359 243S469 313 543 247S607 202 650 206', '#0d1341', cold, 5.2, 13) +
    ridge('M-10 257C113 171 195 236 300 291S482 334 558 279S610 248 650 253', '#070e29', cold, 6, 10)
}

function lofi({ gradient, sky, glow, stars, reflection, int }) {
  const lake = gradient(['#ffd9a1', '#629790', '#1d545f'])
  const pine = (x, y, size, ink) =>
    `<g transform="translate(${x} ${y}) scale(${size})">` +
    path('M-2 0V-22L-25-16L-13-34L-20-32L-10-49L-16-47L-5-69L-10-66L0-100L10-66L4-69L16-47L10-48L21-32L12-34L24-17L2-22V0Z', ink) + '</g>'
  return sky('#28515a', '#80b6a2', '#ffd4a6', '#d2a480') +
    stars(115) + glow(454, 124, 184, 162, '#ffe4b2', 0.7) +
    disc(454, 124, 62, '#fff0bb') +
    path('M0 160Q140 67 221 112T360 164Q406 155 472 176T650 119V223H0Z', '#386566', 0.7) +
    path('M0 132Q135 88 230 154T410 183Q480 181 531 148T650 148V213H0Z', '#2c5355') +
    repeat(65, i => pine(i * 10, 211 + int(7), (15 + int(28) + Math.abs(420 - i * 10) / 4) / 100, '#244747')) +
    rect(0, 211, 640, 110, lake) + reflection(449, 212, 125, 100, '#ffebad') +
    path('M0 230Q138 198 263 231T380 279L341 283L486 290L433 299Q557 263 650 228V330H0Z', '#112f37') +
    pine(592, 288, 1.85, '#112f37') + pine(634, 267, 2.73, '#112f37') +
    pine(312, 271, 1.07, '#112f37') + pine(182, 257, 1.85, '#112f37') +
    line('M250 71Q345 97 458 64T640 10M250 73Q397 126 643 37', '#192f35', 2.4) +
    path('M243 265L248 41H258L254 265ZM212 64H284V71H212Z', '#182f32') +
    path('M376 115q10-2 15 3q2-9 12-10q-8 2-11 15q-6-5-16-8M347 118q8-2 14 2q2-8 10-10q-8 6-9 14q-7-6-15-6', '#182f32')
}

function garage({ sky, gradient, int, glow, reflection }) {
  const buildings = (dy, ink, accent) => {
    let tower = ''
    for (let x = -10; x < 640;) {
      const w = 17 + int(35)
      const y = 93 + dy + int(89)
      const windows = repeat(14, () =>
        `M${x + 3 + int((w - 8) / 7) * 7} ${y + 6 + int((254 - y) / 8) * 8}h4`)
      tower += rect(x, y, w, 270 - y, ink) +
        rect(x + 7, y - int(14), 3, 17, ink) +
        line(windows, accent, 3.2, 0.74)
      x += w
    }
    return tower
  }
  return sky('#112660', '#7756ce', '#ff769d', '#302661') +
    glow(409, 134, 219, 126, '#ff898e', 0.97) +
    line('M366 44L534 22M455 43L610 24M333 58L421 46', '#ffbac7', 1.6, 0.68) +
    buildings(-12, '#733f8f', '#ffc2b5') +
    buildings(27, '#23245b', '#93cdff') +
    rect(0, 241, 640, 79, gradient(['#54317d', '#13173e'])) +
    reflection(411, 241, 226, 85, '#ec79ad') + reflection(576, 243, 89, 80, '#69aff3') +
    path('M493 211L498 17H509L514 211Z', '#141540') +
    line(repeat(10, i => `M504 ${26 + i * 10}L${196 + i * 29} 217M504 ${26 + i * 10}L${771 - i * 27} 217`), '#181942', 2.7) +
    line('M502 17V202', '#f97bb3', 2) + disc(503, 14, 3.5, '#ff4265') +
    path('M0 199L660 224V236L0 225ZM135 211H174V265H135ZM482 223H525V267H482Z', '#101136') +
    line('M0 198L660 223', '#ffe0c5', 3) + line('M0 220L660 231', '#ff417d', 4) +
    path('M0 258H95L326 320H0Z', '#100f30')
}

function drumAndBass({ sky, glow, rand, int }) {
  const polar = (a, r) => `${round(454 + cos(a) * r)} ${round(145 + sin(a) * r)}`
  const streaks = color => line(repeat(48, () => {
    const a = rand() * 2 * PI
    const r = 51 + int(183)
    return `M${polar(a, r)}L${polar(a, r * (1.3 + rand()))}`
  }), color, 1.3 + int(3), 0.8)
  return sky('#081b23', '#0e3528', '#06160f') + glow(454, 145, 260, 231, '#4bb74b', 0.55) +
    streaks('#41bea5') + streaks('#c4ff37') +
    repeat(6, i => {
      const radius = 30 + 4.3 * i * i
      return `<circle cx="454" cy="145" r="${radius}" fill="none" stroke="${i % 2 ? '#40edd3' : '#caff38'}" stroke-width="${i + 1}" stroke-dasharray="${i * 13 + 19} 8 5 6" transform="rotate(${i * 37} 454 145)"/>`
    }) +
    disc(454, 145, 39, '#07171a') + glow(454, 145, 192, 12, '#eaff9d') +
    glow(454, 145, 104, 7, '#c6fff7') + glow(454, 145, 32, 32, '#efffbd') +
    disc(454, 145, 7, '#ffffff')
}

function deepHouse({ sky, glow, int, gradient }) {
  const ray = gradient([['#9bfff9', 0.4], ['#40c4e6', 0]])
  const manta = (x, y, tilt, size, ink) =>
    `<g transform="translate(${x} ${y}) rotate(${tilt}) scale(${size})">` +
    path('M0 17Q-46 5-115-58C-71-49-33-45-21-26Q-11-40-18-51Q-6-47-5-33L6-33Q16-51 26-51Q18-38 21-26Q59-40 115-27C74-14 40 14 4 17C-6 55 64 72 62 126C56 85-11 58 0 17Z', ink) +
    line('M-103-52Q-42-40-21-25M23-25Q53-35 104-28', '#8efffa', 1.8) + '</g>'
  return sky('#3bf3dd', '#157d9e', '#073f75', '#031c41') +
    glow(425, 0, 206, 120, '#ceffe4', 0.87) +
    repeat(17, i => path(`M${308 + i * 11} 0l${int(23)} 0L${107 + i * 29} ${113 + int(206)}Z`, ray)) +
    line(repeat(60, () => `M${int(640)} ${int(17)}h${int(65)}`), '#d2fffc', 2.1, 0.35) +
    path('M0 200L166 219L227 189L330 261L430 287L565 246L640 159V320H0Z', '#084268') +
    path('M0 269L177 210L292 277L409 324L523 287L597 229L640 207V320H0Z', '#052546') +
    manta(301, 101, -32, 0.34, '#125068') + manta(562, 201, 19, 0.39, '#0b2f48') +
    manta(442, 147, -18, 1.05, '#041d34') +
    line(repeat(87, () => `M${int(640)} ${int(320)}h2`), '#79fcea', 2.4, 0.55)
}

function trap({ sky, glow, gradient, stars, int }) {
  return sky('#180f21', '#761e3b', '#ce3029', '#540d1f') +
    stars(104) + glow(429, 120, 173, 168, '#ff2c24') +
    disc(429, 120, 92, gradient(['#ffac72', '#ff633d', '#fc192b'])) +
    path('M0 182L302 121L389 177L456 161L510 176L611 102L640 110V248H0Z', '#8e1227') +
    path('M0 173L227 157L277 194L328 158L367 143L411 108L425 111L447 95L461 99L493 128L523 151L556 170L640 207V320H0Z', '#351127') +
    path('M265 207L402 114L376 159L419 111L426 112L391 164L448 95L456 99L432 114L414 159L406 153L339 215L373 167L321 211ZM453 100L464 105L493 154L459 125ZM491 135L558 173L528 166L557 190Z', '#d13939') +
    path('M0 115L187 213L341 253L481 217L525 232L650 135V320H0Z', '#1a1021') +
    glow(362, 232, 320, 36, '#f83b3b', 0.82) +
    path('M0 199L203 211L334 288L442 301L525 276L572 220L640 180V320H0Z', '#0c0b16') +
    line(repeat(41, () => `M${int(640)} ${180 + int(140)}l4-3`), '#ff693c', 2.4, 0.9)
}

function ambient({ sky, stars, glow, gradient, reflection }) {
  const planet = gradient(['#ffe5f8', '#c39dfe', '#6253bd', '#39327c'])
  return sky('#151841', '#5544a1', '#cbabd4', '#463679') + stars(155) +
    glow(430, 124, 200, 178, '#bbbaff', 0.83) +
    line('M263 178C239 145 589 26 615 71', '#b9b9ff', 11, 0.71) +
    disc(433, 116, 74, planet) + disc(562, 46, 14, planet) +
    line('M263 178C279 211 633 96 615 71', '#ddcaff', 11, 0.83) +
    line('M247 182C264 229 652 99 629 60', '#f9eaff', 2, 0.95) +
    path('M0 234L245 153L372 229L483 203L545 181L592 206L640 158V263H0Z', '#5d53a4') +
    path('M0 228L240 193L333 211L436 238L526 217L609 183L640 215V243H0Z', '#403984') +
    rect(0, 240, 640, 80, gradient(['#efdbfd', '#575caa', '#201c50'])) +
    reflection(442, 242, 198, 71, '#dacfff') +
    path('M0 183L219 220Q233 255 355 269L221 272L321 320H0ZM640 215Q558 259 490 264Q580 286 640 275Z', '#232558')
}

function funk({ sky, glow, gradient, int }) {
  const palm = (x, y, size, tilt) => {
    const leaves = [-84, -59, -35, -13, 30, 66, 94].map(angle =>
      `<g transform="rotate(${angle})">` +
      path('M0 0Q31-95 122-32Q90-41 73-36L77-45L65-34L53-30L53-38L44-28Q18-21 0 0', '#1e142c') + '</g>'
    ).join('')
    return `<g transform="translate(${x} ${y}) rotate(${tilt}) scale(${size})">` +
      path('M-5-3Q21 129-19 274H8Q24 118 4-6Z', '#1e142c') + leaves + '</g>'
  }
  return sky('#fa5946', '#ffbc3d', '#fcc45a', '#ff5957') +
    glow(431, 153, 182, 170, '#fff7ab') +
    disc(431, 153, 107, '#fff3a7') +
    line(repeat(17, () => `M${int(640)} ${81 + int(122)}h${24 + int(152)}`), '#ffc263', 2, 0.69) +
    rect(0, 205, 640, 115, gradient(['#fa5558', '#94235a'])) +
    ['#ef4874', '#ffad37', '#ffdd6e', '#67d4be', '#216f84', '#231630'].map((color, i) =>
      path(`M0 ${113 + 22 * i}C167 ${40 + 22 * i} 206 ${143 + 22 * i} 335 ${218 + 19 * i}S517 ${212 + 19 * i} 640 ${154 + 24 * i}V330H0Z`, color)
    ).join('') +
    palm(577, 70, 0.95, 10) + palm(505, 118, 0.58, -16)
}

function tideLetter({ sky, gradient, glow, stars, reflection, int }) {
  const water = gradient(['#61cdda', '#146aaa', '#0b4586', '#061938'])
  const horizon = gradient([['#62eaff', 0], '#c3fffb', ['#6ccaff', 0]], 'horizontal')
  const sail = gradient(['#fffcea', '#ffecb4', '#ffac62'])
  const hull = gradient(['#ffd186', '#fff4bd', '#ff8744'], 'horizontal')
  const moon = path('M460 30A43 43 0 1 0 498 91A40 40 0 0 1 460 30Z', '#fff8d5')
  // The illuminated inner folds and two shaded flaps meet at the keel.
  const boat = '<g transform="translate(61 0) rotate(-5 435 209)">' +
    path('M339 167L422 187L530 170L481 232L385 231Z', '#be5a50') +
    path('M362 185L433 128L494 190L437 213Z', sail) +
    path('M433 128L438 210L494 190Z', '#ff994f') +
    path('M339 167L435 207L530 170L481 232L385 231Z', hull) +
    path('M339 167L435 207L385 231Z', '#ffae58') +
    path('M435 207L530 170L481 232Z', '#fff7c0') +
    path('M385 231L435 207L481 232Z', '#ed7e44') +
    line('M339 167L435 207L530 170M374 177L433 128L483 179', '#fffce4', 2.4) +
    '</g>'
  const glitter = repeat(3, i => line(repeat(22, () =>
    `M${int(645)} ${160 + int(145)}l${int(12) + 1}-1`), '#aefff9', i + 0.8, 0.28 + i * 0.17))
  const spark = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">` +
    path('M0-12L2-2L10 0L2 2L0 12L-2 2L-10 0L-2-2Z', '#fff5cb') + '</g>'
  return sky('#071844', '#2054aa', '#73e6f4', '#084588') + stars(142) +
    glow(452, 73, 146, 136, '#51dbfa', 0.7) +
    glow(452, 78, 82, 77, '#fff0bd', 0.47) + moon +
    glow(414, 148, 212, 41, '#ffbca8', 0.58) +
    path('M0 89Q98 114 228 115T367 132L163 127ZM540 115Q602 112 640 94V108Z', '#96e8f8', 0.39) +
    path('M0 121Q131 83 274 137L321 137L376 153H0ZM523 153L570 138L598 138L640 116V153Z', '#245397') +
    rect(0, 153, 640, 167, water) + rect(265, 152, 364, 2, horizon) +
    glow(454, 160, 131, 43, '#aaffef', 0.66) +
    reflection(453, 154, 204, 122, '#c2fffb') +
    path('M0 169C217 113 312 226 474 196S595 172 640 176V320H0Z', '#0c4c89', 0.7) +
    path('M0 170C244 175 282 247 411 221S575 181 640 191V320H0Z', '#06336c', 0.65) +
    glitter + glow(494, 201, 111, 66, '#ffb247', 0.39) +
    reflection(497, 226, 114, 75, '#ffb558') + boat +
    path('M0 228C251 173 411 255 507 230Q625 210 681 238V320H0Z', '#083662', 0.38) +
    line('M363 229Q443 242 507 230T649 227M451 248L551 238M422 244L490 241', '#9dfff7', 2.5, 0.81) +
    path('M0 249C165 243 243 212 397 272S542 270 640 234V320H0Z', '#041c45', 0.76) +
    line('M246 238Q307 236 397 272T547 279M485 318Q556 309 631 264', '#36b4e1', 2.6, 0.59) +
    spark(525, 66, 0.85) + spark(377, 92, 0.65) + spark(536, 135, 0.48) +
    spark(383, 190, 0.63) + spark(613, 213, 0.83) + spark(438, 258, 0.52)
}

function nightTrain({ sky, gradient, glow, stars, int }) {
  const windows = gradient(['#ffe59c', '#ffb452', '#ff7f69'])
  const enamel = gradient(['#cecffa', '#8586dd', '#4b4d9e'])
  const glass = gradient(['#25366f', '#0d1641', '#101029'])
  const headlight = gradient([['#ffb566', 0], '#fff0c1', ['#ffb566', 0]], 'horizontal')
  // Taper the train's side panels towards a shared vanishing point.
  const side = (t, y) => `${round(154 + 268 * t)} ${round(185 + (y - 185) * t)}`
  const panel = (a, b, top, bottom, color) =>
    path(`M${side(a, top)}L${side(b, top)}L${side(b, bottom)}L${side(a, bottom)}Z`, color)
  const cars = panel(0.07, 1, 84, 232, '#35356d') +
    panel(0.07, 1, 88, 98, '#a99fec') +
    panel(0.07, 1, 167, 182, '#ab437f') +
    panel(0.07, 1, 182, 192, '#8e88ce') +
    panel(0.07, 1, 209, 232, '#111333') +
    repeat(14, i => {
      const a = 0.06 + 0.93 * 0.83 ** i
      const b = 0.06 + 0.93 * 0.83 ** (i + 1)
      const door = i % 4 === 1
      return panel(a, b, 106, 165, '#171940') +
        panel(a - (a - b) * 0.12, b + (a - b) * 0.15, 113, 160, windows) +
        (door ? line(`M${side(a, 99)}L${side(a, 208)}L${side(b, 208)}L${side(b, 99)}`, '#151742', 2) : '')
    })
  const cab = path('M412 97Q413 79 431 78H520Q536 80 538 98L545 206Q544 222 531 224H427Q412 223 412 201Z', enamel) +
    path('M420 106Q420 87 435 87H516Q529 87 530 99L534 159Q535 168 525 168H428Q419 168 420 158Z', glass) +
    path('M420 124L466 112V146L420 157ZM484 112L529 99L533 144L484 157Z', '#828bea', 0.32) +
    path('M421 151L444 113H451L423 156ZM490 158L520 110H524L496 158Z', '#9786d2', 0.56) +
    rect(444, 91, 67, 16, '#100f26') + rect(456, 95, 43, 7, '#ffb25f') +
    line('M475 110V166M421 110H531', '#091434', 4) +
    path('M412 173H542L543 191H412Z', '#d03c70') +
    path('M408 209H547V219L532 232H426L411 222Z', '#151632') +
    rect(464, 213, 29, 13, '#343964') + rect(472, 221, 12, 12, '#090d29')
  const beams = [436, 521].map(x =>
    rect(x - 15, 174, 30, 15, '#1d1b40') +
    glow(x, 182, 51, 37, '#ffab53', 0.83) +
    rect(x - 61, 180, 122, 3, headlight) +
    rect(x - 10, 178, 20, 8, '#fffacb') +
    path(`M${x - 3} 189l27 93 75 13-94-106Z`, gradient([['#ffdf95', 0.44], ['#ff837b', 0]]))
  ).join('')

  return sky('#101344', '#5a49be', '#ec77ac', '#3b2762') + stars(122) +
    glow(261, 155, 284, 119, '#ff936d', 0.78) +
    line('M293 64L389 23M535 37L612 16M338 38L383 19', '#ffcdef', 1.6, 0.57) +
    repeat(32, i => {
      const y = 124 + int(55)
      return rect(i * 21, y, 22, 202 - y, '#29225d') +
        line(repeat(4, () => `M${i * 21 + 2 + int(3) * 6} ${y + 6 + int(3) * 6}h4`), '#df9bb9', 2.8)
    }) +
    line('M154 185L651-8M154 185L591-7M172 125L633 9M96 35L345 92L640 42', '#100f35', 2) +
    path('M586 18H596V212H586ZM338 90L594 12V20L338 94ZM266 87H272V186H266ZM128 127L332 73V78L128 131Z', '#171744') +
    line('M494 85L449 60L478 39H505M411 85L456 60L429 49', '#141541', 4) +
    rect(0, 192, 640, 128, gradient(['#241d46', '#111639', '#0a0c24'])) +
    path('M152 185C480 216 557 234 640 261V320H496Q470 258 152 185Z', '#302153') +
    line('M357 231L558 228M389 242L597 239M431 257L636 253M465 278L640 273M497 306L640 301', '#151330', 7) +
    line('M176 188Q568 246 552 330M176 190Q630 231 698 293', '#635490', 9) +
    line('M176 185Q568 243 552 327M176 187Q630 228 698 290', '#ffb8bf', 2.8) +
    path('M0 193C217 193 375 253 419 320H0Z', '#111331') +
    line('M0 218Q169 241 264 322M0 203C217 203 367 261 395 328', '#504982', 6) +
    line('M0 213Q169 236 264 317M0 199C217 199 367 257 395 324', '#bc78af', 2) +
    cars + cab + beams + glow(479, 96, 56, 20, '#ffc274', 0.42)
}

const covers = [synthwave, lofi, garage, drumAndBass, deepHouse, trap, ambient, funk, tideLetter, nightTrain]
