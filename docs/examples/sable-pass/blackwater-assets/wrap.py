"""Fit the V04 vinyl using measured stations on the finished RS shell."""
def wrap(positions, normals, faces, materials):
    # The outside 10 cm of windscreen becomes a fully opaque sun strip.
    original = faces[1]
    header = []
    clear = []
    for tri in zip(original[::3],original[1::3],original[2::3]):
        x,y,z = [sum(axis)/3 for axis in zip(*(positions[i] for i in tri))]
        (header if abs(x)<.57 and -.745<z<-.62 and y>1.265 else clear).extend(tri)
    faces[1] = clear
    coords = {}
    seams = {}
    body = faces[0]
    count = len(body)
    body.extend(header)
    for j in range(0,len(body),3):
        tri = body[j:j+3]
        x,y,z = [sum(axis)/3 for axis in zip(*(positions[i] for i in tri))]
        if j >= count:
            chart = 'header'
        elif abs(x)<.697 and y>1.26 and -.69<z<.806:
            chart = 'lid'
        elif y>.794 and abs(x)<.724 and z<-1.17:
            chart = 'bonnet'
        elif abs(x)<.742 and (z>1.52 or z<-1.95):
            chart = 'tail' if z>0 else 'chin'
        elif abs(x)>.68 and y<1.074:
            chart = 'driver' if x>0 else 'co'
        else:
            chart = 'base'
        for k, old in enumerate(tri):
            # Split only the seams. Lighting normals still cross every island.
            def fit(value, low, high):
                return min(high, max(low, value))
            if (old, chart) not in seams:
                a,b,c = positions[old]
                if chart in ('driver','co'):
                    u = 512 + c*(-230 if chart=='driver' else 230)
                    v = fit(233-b*211,6,188) + (0 if chart=='driver' else 195)
                elif chart=='bonnet':
                    u,v = 209-228*a, fit(395-242*(c+1.16),396,612)
                elif chart=='lid':
                    u,v = 570-185*a, fit(501-152*c,398,606)
                elif chart in ('tail','chin'):
                    u = 865+fit((1 if chart=='tail' else -1)*181*a,-136,136)
                    v = fit(395+144*(1.047-b)+min(0,132*(c-1.989)),397,521) if chart=='tail' else 510
                elif chart=='header':
                    u,v = 870-264*a, fit(587-436*(c+.75),534,603)
                else:
                    u,v = 16,7
                new = old
                if old in coords:
                    new = len(positions)
                    positions.append(positions[old])
                    normals.append(normals[old])
                seams[(old,chart)] = new
                coords[new] = (u/1024,v/616)
            body[j+k] = seams[(old,chart)]
    materials[0]['pbrMetallicRoughness'].update(baseColorFactor=[1,1,1,1],
        baseColorTexture={'index':0}, metallicFactor=.23, roughnessFactor=.32)
    materials[0]['extensions']['KHR_materials_clearcoat'].update(clearcoatFactor=.68,clearcoatRoughnessFactor=.18)
    for m in materials:
        if m.get('name')=='#de681e':
            m['pbrMetallicRoughness']['baseColorFactor']=[.96,.114,.009,1]
    return coords


def embed(g, binary, path):
    img = path.read_bytes()
    index = len(g['bufferViews'])
    g['bufferViews'].append(dict(buffer=0,byteOffset=len(binary),byteLength=len(img)))
    binary.extend(img)
    binary.extend(bytes(-len(binary)%4))
    g['samplers']=[dict(magFilter=9729,minFilter=9987,wrapS=33071,wrapT=33071)]
    g['images']=[dict(bufferView=index,mimeType='image/png',
                      extras=dict(riffglassTexture=dict(version=1,maxSide=1024)))]
    g['textures']=[dict(sampler=0,source=0)]
