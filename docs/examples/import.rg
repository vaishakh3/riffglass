// A model made in another tool, read from a GLB file in the project.
// The import is an ordinary Mesh: it can be moved, painted, merged and exported.
input wedge: Mesh = meshFile("models/wedge.glb")

const Pair = merge([
    wedge.namespaceParts("left").at(-1m, 0m, 0m),
    wedge.namespaceParts("right").at(1m, 0m, 0m)
])

export Pair to "assets/pair.glb"
