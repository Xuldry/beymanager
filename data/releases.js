// Explicit retail releases for BX/UX blades: exact parts per set, one entry
// per release (same shape as data/cx_products.js). An entry here is both a
// row in "Add a bey I bought" and a color variant of each part it contains.
// "id" is what owned copies are stored under — never rename one.
// "source": "owner" = parts reported by the app's owner from the box, not yet
// matched to a product code.
window.RELEASES_DATA = [
  {"id": "rel-CobaltDrake-4-60LF", "name": "Cobalt Drake 4-60LF", "codes": [], "hasbroCodes": [], "blades": ["CbDr"], "ratchet": "4-60", "bit": "LF", "source": "owner"},
  {"id": "rel-BiteCroc-3-60LF", "name": "CrocoCrunch 3-60LF", "hasbroName": "Bite Croc 3-60LF", "codes": [], "hasbroCodes": [], "blades": ["CrCr"], "ratchet": "3-60", "bit": "LF", "source": "owner"},
  {"id": "rel-StingUnicorn-3-60LF", "name": "UnicornSting 3-60LF", "hasbroName": "Sting Unicorn 3-60LF", "codes": [], "hasbroCodes": [], "blades": ["UnSt"], "ratchet": "3-60", "bit": "LF", "source": "owner"}
];
