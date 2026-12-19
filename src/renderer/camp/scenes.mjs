// The six looks, matching the scene names in forest.js and Settings. Same campsite each time;
// the trees, paint, sky, light and weather change.
const BARK = ['#2a1f18', '#35281e', '#403026', '#4b392c'];
const DIRT = ['#4a3424', '#553c2a', '#604531', '#6b4e38'];
const PATH = ['#5d4935', '#67523c', '#725b43', '#7d654b'];

export const SCENES = {
  forest: {
    kind: 'pine',
    paint: { grass: ['#33512c', '#3c5e32', '#466b38', '#52783f'], leaves: ['#27503a', '#2f5f41', '#3a6e49', '#488257'], dirt: DIRT, path: PATH, bark: BARK },
    blades: ['#24401f', '#6f9a4a'], flowers: ['#e2b65f', '#ece7d8', '#a597c9'], cap: '#b4503c',
    sky: ['#06121f', '#0f3040', '#2c6262'], stars: 0.75, clouds: 0.5,
    moon: { light: '#9fc4e8', power: 1.5, disc: '#eef4ff', size: 0.030, glow: 0.5 },
    fog: ['#1b3a3c', 0.0095], ambient: 0.85, haze: 0.9, weather: 'firefly', count: 46,
  },
  winter: {
    kind: 'pine', snow: 1,
    paint: { grass: ['#c3d2e0', '#d2deea', '#dfe8f1', '#ebf1f7'], leaves: ['#1c3434', '#22403e', '#2a4c48', '#345853'], dirt: ['#4a3d38', '#554741', '#5f5049', '#6a5a52'], path: ['#a5b4c4', '#b4c2d0', '#c2ceda', '#8d8f94'], bark: BARK },
    blades: ['#50614e', '#dfe9f2'], flowers: ['#b9d4ee', '#dfeaf6'], cap: '#9c4a48',
    sky: ['#081222', '#1a3352', '#567a9c'], stars: 0.7, clouds: 0.7,
    moon: { light: '#a9c9f2', power: 1.15, disc: '#f3f8ff', size: 0.030, glow: 0.6 },
    fog: ['#34506c', 0.0105], ambient: 0.46, haze: 0.9, weather: 'snow', count: 900,
  },
  autumn: {
    kind: 'leafy',
    paint: { grass: ['#4f4a25', '#5c542a', '#695e30', '#776837'], leaves: ['#8f3c1c', '#b25420', '#cc7427', '#dd9a38'], dirt: DIRT, path: PATH, bark: BARK },
    blades: ['#463c1c', '#b39a4a'], flowers: ['#dd8b62', '#e2b65f', '#c4572f'], cap: '#c06a35',
    sky: ['#14121e', '#3a2a35', '#96603f'], stars: 0.45, clouds: 0.8,
    moon: { light: '#f2c08a', power: 1.35, disc: '#ffe2b0', size: 0.032, glow: 0.7 },
    fog: ['#543a2c', 0.0092], ambient: 0.52, haze: 0.9, weather: 'leaf', count: 70,
  },
  blossom: {
    kind: 'leafy',
    paint: { grass: ['#33502f', '#3d5c36', '#48693e', '#557747'], leaves: ['#c06d90', '#d688a8', '#e6a3bf', '#f4c4d6'], dirt: DIRT, path: ['#6b5348', '#775e52', '#82695c', '#c58fa6'], bark: ['#2c1f22', '#37282b', '#423134', '#4e3b3d'] },
    blades: ['#2b4527', '#86a860'], flowers: ['#eca9c1', '#f8dbe5', '#ffffff'], cap: '#c86d8e',
    sky: ['#171230', '#473158', '#b06f8c'], stars: 0.55, clouds: 0.8,
    moon: { light: '#f3bcd8', power: 1.2, disc: '#ffeaf3', size: 0.032, glow: 0.7 },
    fog: ['#5d4058', 0.009], ambient: 0.5, haze: 0.8, weather: 'petal', count: 110,
  },
  sunset: {
    kind: 'pine',
    paint: { grass: ['#45502b', '#515c31', '#5e6838', '#6d7540'], leaves: ['#31452f', '#3c5336', '#4a6040', '#5a6f4a'], dirt: DIRT, path: PATH, bark: ['#33231c', '#402d24', '#4c372c', '#5a4235'] },
    blades: ['#3d4320', '#b5a050'], flowers: ['#f0a95c', '#eca9c1', '#ece7d8'], cap: '#b4503c',
    sky: ['#2a1c4a', '#8f3d66', '#f0844a'], stars: 0.2, clouds: 1,
    moon: { light: '#ff9a54', power: 2.6, disc: '#ff9f45', size: 0.050, glow: 1.3, sun: true },
    fog: ['#8a4c48', 0.0085], ambient: 0.5, haze: 1.2, weather: 'firefly', count: 26,
  },
  night: {
    kind: 'pine',
    paint: { grass: ['#2c4434', '#344f3c', '#3d5b45', '#48684f'], leaves: ['#22405a', '#2a4c66', '#335a72', '#3f6a80'], dirt: ['#41343a', '#4b3d43', '#56474c', '#615156'], path: ['#524854', '#5d525d', '#675c66', '#726670'], bark: ['#221d26', '#2c2630', '#36303a', '#403944'] },
    blades: ['#203528', '#5f8a6a'], flowers: ['#ecd283', '#a5b8e8', '#ece7d8'], cap: '#7d5aa8',
    sky: ['#040714', '#101a3a', '#2b3f72'], stars: 1.4, clouds: 0.35, milky: 1,
    moon: { light: '#a3b6ee', power: 1.35, disc: '#f2cf6c', size: 0.062, glow: 0.65, cheese: true },
    fog: ['#1c2a50', 0.009], ambient: 0.8, haze: 0.9, weather: 'firefly', count: 80,
  },
};
