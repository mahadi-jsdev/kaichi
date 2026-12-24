/** The small amount of WebGL plumbing the editor needs. */
export interface Target {
  tex: WebGLTexture
  fbo: WebGLFramebuffer
  w: number
  h: number
}
export type Value = number | readonly number[] | { tex: WebGLTexture | null; three?: boolean }

const VERTEX = `#version 300 es
out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`

interface Program {
  program: WebGLProgram
  places: Map<string, { at: WebGLUniformLocation; type: number }>
}

export class GL {
  readonly gl: WebGL2RenderingContext
  readonly canvas: HTMLCanvasElement | OffscreenCanvas
  private programs = new Map<string, Program>()
  private spare: Target[] = []
  private format: number

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }) as WebGL2RenderingContext | null
    if (!gl) throw new Error('This browser has 3D graphics (WebGL 2) turned off, and the editor needs them to draw. Restart the browser, or try the newest Chrome or Edge.')
    this.gl = gl
    // Sixteen-bit layers keep gradients smooth through several colour changes.
    this.format = gl.getExtension('EXT_color_buffer_float') ? gl.RGBA16F : gl.RGBA8
    gl.getExtension('OES_texture_float_linear')
    gl.bindVertexArray(gl.createVertexArray())
  }

  private compile(code: string): Program {
    const { gl } = this, program = gl.createProgram()
    const shaders = [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, code]] as const
    for (const [type, text] of shaders) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, text)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}\n${text}`)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Shader: ${gl.getProgramInfoLog(program)}`)
    const places: Program['places'] = new Map()
    for (let i = 0; i < (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0); i++) {
      const info = gl.getActiveUniform(program, i)!
      places.set(info.name.replace('[0]', ''), { at: gl.getUniformLocation(program, info.name)!, type: info.type })
    }
    return { program, places }
  }

  /** Runs a fragment shader over a whole target, or over the canvas. */
  draw(code: string, target: Target | null, values: Record<string, Value>) {
    const { gl } = this
    let p = this.programs.get(code)
    if (!p) this.programs.set(code, (p = this.compile(code)))
    gl.useProgram(p.program)
    let unit = 0
    for (const [name, value] of Object.entries(values)) {
      const place = p.places.get(name)
      if (!place) continue
      if (typeof value === 'number') {
        if (place.type === gl.INT || place.type === gl.BOOL) gl.uniform1i(place.at, value)
        else gl.uniform1f(place.at, value)
      } else if ('tex' in value) {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(value.three ? gl.TEXTURE_3D : gl.TEXTURE_2D, value.tex)
        gl.uniform1i(place.at, unit++)
      } else if (place.type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(place.at, false, value as number[])
      else if (place.type === gl.FLOAT) gl.uniform1fv(place.at, value as number[])
      else if (value.length % 4 === 0 && place.type === gl.FLOAT_VEC4) gl.uniform4fv(place.at, value as number[])
      else if (place.type === gl.FLOAT_VEC3) gl.uniform3fv(place.at, value as number[])
      else gl.uniform2fv(place.at, value as number[])
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fbo ?? null)
    gl.viewport(0, 0, target?.w ?? this.canvas.width, target?.h ?? this.canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  texture(smooth = true): WebGLTexture {
    const { gl } = this, tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    return tex
  }

  /** Borrow a layer to draw on; give it back when done. */
  borrow(w: number, h: number): Target {
    const at = this.spare.findIndex((t) => t.w === w && t.h === h)
    if (at >= 0) return this.spare.splice(at, 1)[0]
    const { gl } = this, tex = this.texture(), fbo = gl.createFramebuffer()
    gl.texStorage2D(gl.TEXTURE_2D, 1, this.format, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, fbo, w, h }
  }
  giveBack(...targets: Target[]) {
    this.spare.push(...targets)
    while (this.spare.length > 10) this.free(this.spare.shift()!)
  }
  private free(t: Target) {
    this.gl.deleteTexture(t.tex)
    this.gl.deleteFramebuffer(t.fbo)
  }
  empty(t: Target, colour: readonly number[] = [0, 0, 0, 0]) {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo)
    gl.clearColor(colour[0], colour[1], colour[2], colour[3])
    gl.clear(gl.COLOR_BUFFER_BIT)
  }
  stop() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
