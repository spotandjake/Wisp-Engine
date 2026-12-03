// Import the engine module for the primitives helpers and types
import super::engine::{ 
  renderer,
  apply_fragment_processing,
  hold_unused_data_for_picking_pass,
  hold_unused_data_for_rendering_pass,
  objectID,
};

// Bind our uniforms
@group(1) @binding(0)
var<uniform> model: Model;

/** The attributes of the model itself. */
struct Model {
  /** The model matrix in world space. */
  modelMatrix: mat4x4<f32>,
  /** The normal matrix in world space. */
  normalMatrix: mat3x3<f32>,
  /** Whether the model is highlighted. */
  isHighlighted: u32
};

// Setup our vertex shader
/** The input to the vertex shader. */
struct VertexInput {
  /** The position of the vertex in object space. */
  @location(0) position: vec3<f32>,
  /** The normal of the vertex in object space. */
  @location(1) normal: vec3<f32>,
  /** The tangent of the vertex in object space. */
  @location(2) tangent: vec4<f32>,
  /** An optional vertex color */
  @location(3) color: vec4<f32>,
  /** An optional vertex uv */
  @location(4) uv: vec2<f32>,
};
/** The output of the vertex shader. */
struct VertexOutput {
  /** The position of the vertex in clip space. */
  @builtin(position) position: vec4<f32>,
  /** The position of the vertex in world space (for lighting)). */
  @location(0) worldPosition: vec3<f32>,
  /** The normalized normal of the vertex (for lighting). */
  @location(1) normal: vec3<f32>,
  /** The tangent of the vertex (for lighting). */
  @location(2) tangent: vec4<f32>,
  /** The color of the vertex. */
  @location(3) color: vec4<f32>,
  /** The uv coordinates of the vertex. */
  @location(4) uv: vec2<f32>,
};

/** The vertex shader, takes a VertexInput and returns a VertexOutput. */
@vertex
fn vertex_main(input: VertexInput) -> VertexOutput {
  // Compute the position
  let worldPosition = model.modelMatrix * vec4<f32>(input.position, 1.0);
  let clipPosition = renderer.viewProjection * worldPosition;
  let normal = normalize(model.normalMatrix * input.normal);
  // Process the tangent
  let worldTangent =
  model.modelMatrix * vec4<f32>(input.tangent.xyz, 0.0);
  // Pack our output 
  var output: VertexOutput;
  output.position = clipPosition;
  output.worldPosition = worldPosition.xyz;
  output.normal = normal;
  output.tangent = vec4<f32>(
    normalize(worldTangent.xyz),
    input.tangent.w
  );
  output.color = input.color;
  output.uv = input.uv;

  return output;
}

/** The fragment shader, takes a VertexOutput and returns a color. */
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4<f32> {
  hold_unused_data_for_rendering_pass();

  let shadedColor =  apply_fragment_processing(
    input.worldPosition,
    input.normal,
    input.tangent,
    input.uv,
    input.color
  );

  // Give highlighted objects a slight tint
  if (model.isHighlighted != 0u) {
    return vec4<f32>(
      mix(shadedColor.rgb, vec3<f32>(1.0, 0.65, 0.05), 0.35),
      shadedColor.a
    );
  }

  return shadedColor;
}

@fragment
fn fragment_main_picking(input: VertexOutput) -> @location(0) u32 {
  hold_unused_data_for_picking_pass();
  return objectID;
}