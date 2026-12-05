# Silicone Mould Maker

A browser app that turns an STL of an object (a teddy bear, a figurine, a soap shape…) into a
**3D-printable mould shell for silicone casting**. The shell follows the shape of the object at a
fixed distance, so you pour far less silicone than with a rectangular mould box (≈70 % less for
the demo teddy).

Everything runs locally in your browser. Nothing is uploaded.

## What it generates

| Part | Description |
| --- | --- |
| **Shell half A / B** | An offset shell around the master, split along a vertical plane. Each half has a flange that is lined up with **alignment pins** (blind sockets in both halves plus printable loose pins, held shut with external clamps) or, optionally, M3 bolt holes. Each half ends in an outward **bottom lip** that stands on the base plate. By default the halves are exported standing on that lip (add supports under the top of the shell). |
| **Pour funnel** | Placed automatically at the highest point of the silicone cavity. A short pour neck, as wide as the pour hole, is blended into the shell under the funnel, so narrow or pointy tops (like a cone tip) widen smoothly into the funnel instead of being cut away by the hole. |
| **Air vents** | The app works out where air would be trapped as silicone fills the mould (local high points of the cavity) and drills a vent above each one. Pockets that sit under an overhang of the model can't be vented; they're shown in red with advice. |
| **Side seam seal** | By default a **tongue and groove**: a rib with a chamfered tip stands out of half A's split face, just outside the shell wall, and slides into a matching groove in half B. It runs all the way round the cavity, so it both seals and lines up the halves. Alternatives: a **gasket channel** in both faces with an exported TPU gasket strip (or 2 mm O-ring cord), or flat faces. |
| **Base plate** | A flat plate with a **raised platform** the master sits on. The shell walls continue below the master and wrap around the platform with a 0.2 mm gap, and each half's bottom lip sits flat on the plate. **Pegs** on the plate fit holes in the lip, and you clamp the lip to the plate. Silicone would have to get down past the platform and then out under the clamped lip. By default the **master is fused to the base** in one STL ("Base + master"), so it prints exactly where the halves expect it. A thin foot, hidden inside the master's footprint, overlaps the two so the slicer merges them into one solid. Turn this off to get a separate base with a pocket matching the master's footprint, for gluing in a master you already have. The underside of the plate is **engraved with the silicone needed** ("SILICONE / 55 g"), mirrored so it reads when the plate is turned over. |

The lowest face of the model sits on the base plate and becomes the opening of the finished silicone
mould (where resin is poured in later), so orient the model with its flat bottom down.

## Settings

- **Rotate**: type X / Y / Z angles in 0.5° steps (applied about the X, then Y, then Z axis), or use the +90 buttons.
- **Silicone thickness**: the gap between the master and the shell (default 5 mm).
- **Shell wall**: the printed wall thickness.
- **Shape smoothing**: bridges narrow gaps and concave detail (for example between arms and body) so
  the shell is simpler and has fewer air traps. Set it to 0 to follow the model as closely as possible.
- **Split plane / offset**: where the shell is cut into two halves.
- **Quality**: the voxel grid resolution. Higher settings give smoother shells but take more time and memory, which grows with the cube of this setting. If the grid would be too big for a browser, the app says so and suggests a lower value.
- **Silicone density** (Advanced): used to show the silicone needed in grams (default 1.10 g/ml; check your silicone's datasheet).
- **Halves joined by** (Advanced): alignment pins + clamps (default), bolts, or nothing. Pin diameter, socket depth and clearance are adjustable; the pins can be printed from the exported pins STL or replaced with metal dowels / filament offcuts of the same diameter.
- **Side seam seal, bottom lip, base platform and pegs** (Advanced): the leak-proofing features above, with sizes and fit clearances.
- **Print master with base / Engrave grams under base** (Advanced): fuse the master to the base plate, and engrave the silicone amount on the plate's underside. Both are on by default.
- **Print halves upright** (Advanced): turn it off to export the halves lying on their split face instead (no supports). This doesn't work for the tongue half, which always stays upright.
- **Advanced**: flange size, joint spacing, pour hole and funnel, vents, and base plate.

## How it works

1. The STL is voxelised. Parity rays are cast along all three axes and a majority vote decides
   inside/outside, so small holes in the mesh are tolerated.
2. An exact Euclidean distance transform gives the distance from every voxel to the master.
   Optional morphological closing (dilate by *g + R*, erode by *R*) smooths the shape.
3. The shell is the band `g ≤ distance ≤ g + wall`, combined with flanges, the funnel, vents, pin sockets / bolt
   holes and the split plane as implicit fields.
4. A merge tree over the cavity, built from the top layer down, finds every local high point where
   air would collect, together with its depth. The deepest one gets the pour funnel and the rest get vents.
5. Marching cubes extracts closed, manifold meshes, then light Taubin smoothing is applied. The flat
   faces stay locked so the halves seal.

The heavy work runs in a Web Worker. A 160–200 grid takes a few seconds.

## Development

```bash
npm install
npm run dev      # dev server
npm run build    # type-check + production build into dist/
npm test         # generates a mould for the demo teddy in Node and checks the meshes are watertight
```

The build is static with relative paths, so `dist/` can be hosted anywhere (GitHub Pages, Netlify, etc.).

### GitHub Pages

`.github/workflows/deploy.yml` builds and deploys the site on every push to `main`. To turn it on, go to
**Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**. The site is published at
`https://<user>.github.io/silicone-mould-maker/`.

## Casting workflow

1. Print both halves (standing on their bottom lip, with supports under the top) and the base + master (PLA/PETG, 3+ perimeters). Smooth the master well, since every layer line shows in the silicone.
2. If you print the base on its own instead, glue your master into the footprint pocket on the base platform.
3. Close the halves around the master so the tongue slides into the groove, with the alignment pins in their sockets, and clamp the side flanges together.
4. Wipe a thin film of petroleum jelly (Vaseline) on the tongue, groove, flange faces, base platform and the underside of the lip. It seals the joints and works as a release. Keep it thin, and keep it off the master's visible surfaces, or blobs show up as texture in the mould.
5. Lower the shell onto the base so the walls wrap around the platform and the lip drops over the pegs. Clamp the lip to the plate all round (binder clips work well). A bead of hot glue or sulfur-free clay round the outside of the lip adds extra safety. Ordinary sulfur-based plasticine stops platinum silicone curing.
6. Mix and degas the silicone. Pour slowly in a thin stream into the funnel until silicone appears at the vents.
7. Once cured, open the shell and remove the master (cut the silicone along one side if needed).
   Put the silicone glove back into the shell for support while you cast.
