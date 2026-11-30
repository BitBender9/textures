const HEIGHT_SCALE = 1.0
const LIGHT_DIR = normalize([0.4, 1.0, 0.3])
const DEFAULT_COLOR = new Float32Array([1, 1, 1, 0.3])
const ERROR_COLOR = new Float32Array([1, 0, 1, 0])

async function setup()
{
    window.gl = document.querySelector('canvas').getContext('webgl2')
    const [colorVs, colorFs, texVs, texFs] = await Promise.all([
        loadText('glsl/color_vertex.glsl'),
        loadText('glsl/color_fragment.glsl'),
        loadText('glsl/texture_vertex.glsl'),
        loadText('glsl/texture_fragment.glsl'),
    ])
    window.colorProgram = compile(colorVs, colorFs)
    window.textureProgram = compile(texVs, texFs)
    gl.enable(gl.DEPTH_TEST)

    window.geom = null
    window.materialMode = 'color'
    window.materialColor = new Float32Array(DEFAULT_COLOR)
    window.materialTexture = null
    window.materialLoadId = 0

    document.querySelector('#submit').addEventListener('click', regenerateTerrain)
    document.querySelector('#material').addEventListener('change', onMaterialChange)
    window.addEventListener('resize', fillScreen)
    fillScreen()
    regenerateTerrain()
    tick(0)
}

/**
 * Compiles two shaders, links them together, looks up their uniform locations,
 * and returns the result. Reports any shader errors to the console.
 */
function compile(vs_source, fs_source)
{
    const vs = gl.createShader(gl.VERTEX_SHADER)
    gl.shaderSource(vs, vs_source)
    gl.compileShader(vs)
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS))
    {
        console.error(gl.getShaderInfoLog(vs))
        throw Error("Vertex shader compilation failed")
    }

    const fs = gl.createShader(gl.FRAGMENT_SHADER)
    gl.shaderSource(fs, fs_source)
    gl.compileShader(fs)
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS))
    {
        console.error(gl.getShaderInfoLog(fs))
        throw Error("Fragment shader compilation failed")
    }

    const program = gl.createProgram()
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    {
        console.error(gl.getProgramInfoLog(program))
        throw Error("Linking failed")
    }

    const uniforms = {}
    for(let i=0; i<gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i+=1)
    {
        let info = gl.getActiveUniform(program, i)
        uniforms[info.name] = gl.getUniformLocation(program, info.name)
    }
    program.uniforms = uniforms

    return program
}

function supplyDataBuffer(data, loc, mode)
{
    if (mode === undefined) mode = gl.STATIC_DRAW

    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    const f32 = new Float32Array(data.flat())
    gl.bufferData(gl.ARRAY_BUFFER, f32, mode)

    gl.vertexAttribPointer(loc, data[0].length, gl.FLOAT, false, 0, 0)
    gl.enableVertexAttribArray(loc)

    return buf
}

function setupGeomery(geom)
{
    const triangleArray = gl.createVertexArray()
    gl.bindVertexArray(triangleArray)

    for(let i=0; i<geom.attributes.length; i+=1)
    {
        supplyDataBuffer(geom.attributes[i], i)
    }

    const indices = new Uint16Array(geom.triangles.flat())
    const indexBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)

    return (
    {
        mode: gl.TRIANGLES,
        count: indices.length,
        type: gl.UNSIGNED_SHORT,
        vao: triangleArray
    })
}

function fillScreen()
{
    const canvas = document.querySelector('canvas')
    document.body.style.margin = '0'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.width = canvas.clientWidth
    canvas.height = canvas.clientHeight
    canvas.style.width = ''
    canvas.style.height = ''
    gl.viewport(0, 0, canvas.width, canvas.height)
    window.p = m4perspNegZ(0.1, 10, 1.0, canvas.width, canvas.height)
}

function regenerateTerrain()
{
    const gridsize = Number(document.querySelector('#gridsize').value) || 2
    const faults = Number(document.querySelector('#faults').value) || 0
    window.geom = setupGeomery(generateTerrain(gridsize, faults))
}

function setColorMaterial(rgba)
{
    window.materialMode = 'color'
    window.materialColor = new Float32Array(rgba)
}

function onMaterialChange(event)
{
    const value = event.target.value.trim()

    if (value === '')
    {
        setColorMaterial(DEFAULT_COLOR)
        return
    }

    if (/^#[0-9a-f]{8}$/i.test(value))
    {
        const r = Number('0x' + value.substr(1, 2)) / 255
        const g = Number('0x' + value.substr(3, 2)) / 255
        const b = Number('0x' + value.substr(5, 2)) / 255
        const a = Number('0x' + value.substr(7, 2)) / 255
        setColorMaterial([r, g, b, a])
        return
    }

    if (/[.](jpg|png)$/i.test(value))
    {
        // Bare names like "dolphin.jpg" resolve under images/
        let url = value
        if (!/^(https?:\/\/|\/|images\/)/i.test(value))
        {
            url = 'images/' + value
        }
        const loadId = ++window.materialLoadId
        window.materialTexture = loadTexture(gl, url, 0, {
            onLoad: () => {
                if (loadId !== window.materialLoadId) return
                window.materialMode = 'texture'
            },
            onError: () => {
                if (loadId !== window.materialLoadId) return
                setColorMaterial(ERROR_COLOR)
            },
        })
        return
    }
    // Unrecognized: leave previous material unchanged
}

// Based on MDN "Using textures in WebGL" loadTexture + CS 418 textures guide.
function isPowerOf2(value)
{
    return (value & (value - 1)) === 0
}

function loadTexture(gl, url, slot, handlers)
{
    if (slot === undefined) slot = 0
    if (handlers === undefined) handlers = {}

    const texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + slot)
    gl.bindTexture(gl.TEXTURE_2D, texture)

    // Placeholder pixel until the image finishes loading (MDN).
    const level = 0
    const internalFormat = gl.RGBA
    const width = 1
    const height = 1
    const border = 0
    const srcFormat = gl.RGBA
    const srcType = gl.UNSIGNED_BYTE
    const pixel = new Uint8Array([0, 0, 255, 255]) // opaque blue
    gl.texImage2D(
        gl.TEXTURE_2D,
        level,
        internalFormat,
        width,
        height,
        border,
        srcFormat,
        srcType,
        pixel,
    )

    const image = new Image()
    image.crossOrigin = 'anonymous' // CS 418 textures guide
    image.addEventListener('load', () => {
        gl.activeTexture(gl.TEXTURE0 + slot)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        // Flip image pixels into the bottom-to-top order that WebGL expects (MDN).
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
        gl.texImage2D(
            gl.TEXTURE_2D,
            level,
            internalFormat,
            srcFormat,
            srcType,
            image,
        )

        // CS 418: wrap + filter, then mipmaps after texImage2D.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

        if (isPowerOf2(image.width) && isPowerOf2(image.height))
        {
            gl.generateMipmap(gl.TEXTURE_2D)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        }
        else
        {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        }

        if (handlers.onLoad) handlers.onLoad()
    })
    image.addEventListener('error', () => {
        if (handlers.onError) handlers.onError()
    })
    image.src = url

    return texture
}

function generateTerrain(gridsize, faults)
{
    const n = gridsize
    const positions = new Array(n * n)
    const texCoords = new Array(n * n)
    const step = n === 1 ? 0 : 2 / (n - 1)
    const uvDenom = n === 1 ? 1 : (n - 1)

    for(let row=0; row<n; row+=1)
    {
        for(let col=0; col<n; col+=1)
        {
            const i = row * n + col
            const x = -1 + col * step
            const z = -1 + row * step
            positions[i] = [x, 0, z]
            texCoords[i] = [col / uvDenom, row / uvDenom]
        }
    }

    if (faults <= 0)
    {
        const r = 1
        for(let i=0; i<positions.length; i+=1)
        {
            const x = positions[i][0]
            const z = positions[i][2]
            const d = Math.sqrt(x * x + z * z)
            positions[i][1] = (r >= d) ? Math.sqrt(r * r - d * d) : 0
        }
    }
    else
    {
        for(let f=0; f<faults; f+=1)
        {
            const p0 = positions[Math.floor(Math.random() * positions.length)]
            const theta = Math.random() * Math.PI * 2
            const nx = Math.cos(theta)
            const nz = Math.sin(theta)
            for(let i=0; i<positions.length; i+=1)
            {
                const dx = positions[i][0] - p0[0]
                const dz = positions[i][2] - p0[2]
                if (dx * nx + dz * nz > 0)
                {
                    positions[i][1] += 1
                }
                else
                {
                    positions[i][1] -= 1
                }
            }
        }

        let minH = Infinity
        let maxH = -Infinity
        for(let i=0; i<positions.length; i+=1)
        {
            const h = positions[i][1]
            if (h < minH) minH = h
            if (h > maxH) maxH = h
        }
        const range = maxH - minH
        if (range > 0)
        {
            const mid = 0.5 * (maxH + minH)
            for(let i=0; i<positions.length; i+=1)
            {
                positions[i][1] = HEIGHT_SCALE * (positions[i][1] - mid) / range
            }
        }
    }

    const normals = computeGridNormals(positions, n)
    const triangles = []
    for(let row=0; row<n-1; row+=1)
    {
        for(let col=0; col<n-1; col+=1)
        {
            const i = row * n + col
            triangles.push([i, i + n, i + 1])
            triangles.push([i + 1, i + n, i + n + 1])
        }
    }

    return (
    {
        triangles: triangles,
        attributes: [positions, normals, texCoords]
    })
}

function computeGridNormals(positions, n)
{
    const normals = new Array(n * n)
    for(let row=0; row<n; row+=1)
    {
        for(let col=0; col<n; col+=1)
        {
            const i = row * n + col
            const v = positions[i]
            const north = (row > 0) ? positions[i - n] : v
            const south = (row < n - 1) ? positions[i + n] : v
            const east = (col < n - 1) ? positions[i + 1] : v
            const west = (col > 0) ? positions[i - 1] : v
            normals[i] = normalize(cross(sub(north, south), sub(west, east)))
        }
    }
    return normals
}

function draw(seconds)
{
    gl.clearColor(1, 1, 1, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    if (!window.geom) return

    gl.bindVertexArray(geom.vao)

    const radius = 2.2
    const eyeY = HEIGHT_SCALE * 0.5 + 0.35
    const eye = [radius * Math.cos(seconds / 2), eyeY, radius * Math.sin(seconds / 2)]
    const v = m4view(eye, [0, 0, 0], [0, 1, 0])

    if (materialMode === 'texture' && materialTexture)
    {
        gl.useProgram(textureProgram)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, materialTexture)
        gl.uniform1i(textureProgram.uniforms.image, 0)
        gl.uniform3fv(textureProgram.uniforms.lightdir, LIGHT_DIR)
        gl.uniform3fv(textureProgram.uniforms.lightcolor, [1, 1, 1])
        gl.uniformMatrix4fv(textureProgram.uniforms.mv, false, v)
        gl.uniformMatrix4fv(textureProgram.uniforms.p, false, p)
    }
    else
    {
        gl.useProgram(colorProgram)
        gl.uniform4fv(colorProgram.uniforms.color, materialColor)
        gl.uniform3fv(colorProgram.uniforms.lightdir, LIGHT_DIR)
        gl.uniform3fv(colorProgram.uniforms.lightcolor, [1, 1, 1])
        gl.uniform3fv(colorProgram.uniforms.eyepos, eye)
        gl.uniformMatrix4fv(colorProgram.uniforms.mv, false, v)
        gl.uniformMatrix4fv(colorProgram.uniforms.p, false, p)
    }

    gl.drawElements(geom.mode, geom.count, geom.type, 0)
}

function tick(milliseconds)
{
    const seconds = milliseconds / 1000
    draw(seconds)
    requestAnimationFrame(tick)
}

async function loadText(path)
{
    const res = await fetch(path)
    if (!res.ok)
    {
        throw Error('Failed to load ' + path + ' (open this page via http://localhost, not as a file)')
    }
    return res.text()
}

window.addEventListener('load', setup)
