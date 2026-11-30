#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec3 lightdir;
uniform vec3 lightcolor;
out vec4 fragColor;
in vec3 vnormal;
in vec2 vTexCoord;
void main()
{
    vec3 n = normalize(vnormal);
    vec3 L = normalize(lightdir);
    float lambert = max(dot(n, L), 0.0);
    vec4 tex = texture(image, vTexCoord);
    fragColor = vec4(tex.rgb * lightcolor * lambert, 1.0);
}
