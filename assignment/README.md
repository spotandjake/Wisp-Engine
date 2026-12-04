# Theory

# Question 1: Frame-by-frame teardown — Screen Space Reflections (DOOM 2016)

While looking through the games featured on Adrian Courrèges' blog, I found **Doom (2016)** to be the most interesting, particularly because I think it's a good example of what good rendering tricks can achieve, for a game that came out 10 years ago the graphics are still rather impressive and hold up remarkably well. While there were several techniques that caught my attention, the one I found most interesting was actually the simpler screen space reflections (SSR).

The reason this caught my attention is because while SSR has been around for a long time, reflections themselves are notoriously difficult to implement convincingly, largely because they introduce many of the same challenges as rendering the scene itself.

## What are Screen Space Reflections?

Screen Space Reflections (SSR) is a rendering technique that makes use of information already available in the current frame to approximate reflections. Rather than rendering the scene again from the perspective of a reflective surface or fully committing to raytracing, SSR uses existing screen-space data to determine what should appear in the reflection.

## Implementation in DOOM (2016)

While SSR can actually be implemented using several approaches each with their own tradeoffs, Doom uses a relatively common and straightforward technique. It relies on information already generated during rendering specifically the `depth map`, `normal map`, and `specular map`, alongside the previously rendered frame (before tone-mapping and post processing).

The way I like to think about this is that the depth map provides an approximation of the visible 3D scene, while the normal map describes the orientation of the surfaces in the depth map. Using this information the shader can reconstruct surface positions and trace reflection rays through an approximation of the scene, to determine approximately where they intersect other visible geometry. The specular map can then be used to determine the strength and smoothness of the reflections, wile the previous frame provides color information for the reflected surfaces themselves (The reason we remove the tone-mapping/post-processing is because that runs on top of the reflected surface).

In practice, this produces convincing results at relatively low cost. However, it also introduces a distinctive limitation: reflections only work with geometry that is visible on screen. When a reflected object moves outside the viewport or becomes occluded, it can disappear from the reflection entirely.

DOOM addresses this by combining SSRs with static cubemap reflections. These cubemaps, provide precomputed environmental information. When an SSR result is unavailable, the renderer falls back to these static reflections, producing a more consistent result, that is good enough to trick people in a lot of cases especially a fast paced fps shooter where the user isn't stopping to stare directly at the reflections.

## Modern Approaches

In my research, I found that improvements to reflection rendering generally fall into two interesting areas. The first is hardware ray tracing, which can trace reflections against actual scene geometry rather than relying exclusively on screen space information. This avoids many of SSR's limitations, although it introduces additional computational and implementation costs. The second is improving SSR itself through more efficient traversal and sampling techniques.

### Improving Screen-Space Ray Tracing

At the heart of SSR is ray marching against the depth buffer. There are several ways to improve this process, particularly when it comes to finding intersections efficiently.

![Ray Marching](ray_marching.png)

> Image by `Teadrinker` from [Wikipedia](https://en.wikipedia.org/wiki/Ray_marching#/media/File:Visualization_of_SDF_ray_marching_algorithm.png).

One approach is improving the ray traversal itself. Instead of using basic linear ray marching, where we advance along a ray in small increments and repeatedly compare its depth against the depth buffer which is only as accurate as our step size (and a smaller step size increases cost), we can use techniques such as binary search refinement or perspective correct DDA traversal. Binary search refinement starts with a coarse ray march and, once an intersection is found, repeatedly subdivides the interval between the last two positions to find a more accurate intersection. DDA traversal takes a different approach, stepping through contiguous screen pixels while using perspective correct interpolation to determine the ray's depth. This avoids unnecessary samples and reduces the likelihood of skipping over geometry.

Another interesting technique is hierarchical Z-buffer tracing (Hi-Z). Rather than testing every position against the full-resolution depth buffer, we construct a hierarchy of depth buffers at progressively lower resolutions. This allows the algorithm to test larger screen-space regions at once and skip regions that cannot contain an intersection. When a potential intersection is found, it can descend into finer levels of the hierarchy to resolve it more accurately. This can significantly reduce the number of depth-buffer samples required, and is akin to common collision techniques such as quad tree subdivision.

Finally, stochastic SSR offers another approach, particularly for rough surfaces. Instead of tracing only the ideal reflection direction, it samples multiple directions distributed around it according to the surface's reflection properties. This better approximates the appearance of rough, glossy materials, where reflections are spread across a range of directions rather than concentrated in a single direction. The resulting samples can then be accumulated over multiple frames to improve image quality.

## References

> Markdown doesn't have great support for hanging indents

- A. Courrèges, “DOOM (2016) - Graphics Study - Adrian Courrèges,” Adrian Courrèges, Sept. 09, 2016. https://www.adriancourreges.com/blog/2016/09/09/doom-2016-graphics-study/.
- Morgan McGuire and Michael Mara, Efficient GPU Screen-Space Ray Tracing, Journal of Computer Graphics Techniques (JCGT), vol. 3, no. 4, 73-85, 2014. https://www.mybib.com/tools/ieee-citation-generator

## Question 2: Apple CMF 2026

### What is a CMF?

A Color Matching Function (CMF) is essentially a set of mathematical functions that model how the human eye perceives different wavelengths of visible light. These functions are primarily used alongside a spectrometer to measure the light emitted by a display and translate it into color values that approximate human perception, helping ensure consistency and accuracy.

CMFs are particularly important for display manufacturers and professionals who rely on accurate color reproduction, such as film producers, video editors, graphic designers and game designers. They help ensure that colors are represented consistently across different calibrated displays. For example, two screens might produce slightly different shades of white despite being calibrated to the same standard. A good CMF provides a model for understanding and minimizing these differences, helping ensure that measured colors more closely match what we actually perceive.

This is especially important for professionals working with color-sensitive content. For example, a video editor working on an improperly calibrated monitor might mistake an off-white background for pure white because their display is inaccurately reproducing the color. When that content is viewed on another display, the difference becomes apparent. A more accurate CMF helps reduce these inconsistencies when measuring and calibrating displays.

### Why replace CIE 1931?

CMFs are inherently approximations because human vision varies significantly between individuals. However, the goal is to produce a model that represents average human color perception as accurately as possible.

This is one of the reasons Apple is working to improve upon CIE 1931, the color matching functions that have been widely used since 1931. At the time, display and lighting technologies were considerably different from what we have today. Modern displays particularly LED, QLED and OLED technologies, can produce much narrower bands of light than older display technologies. This exposes limitations in how accurately CIE 1931 models human perception of these light sources.

One consequence is that two displays can be calibrated to produce identical measured color values but still appear different to the human eye. This is particularly noticeable with white and other neutral color, which can appear to have slightly different tints between displays.

### What does Apple CMF 2026 change?

Apple CMF 2026 aims to address these limitations by introducing updated mathematical functions that better account for the physiological characteristics of human vision when observing modern, narrowband light sources.

Although I couldn't find specific details about Apple's implementation, I imagine modern computing plays a role in making more sophisticated models of human color perception and the human eye possible. However, I haven't found evidence that Apple specifically uses advanced light-interaction simulations, so I wouldn't present that as a confirmed part of its approach.

Rather than relying entirely on the CIE 1931 model, Apple uses an updated representation of how we perceive these light sources. This allows display measurements and calibration targets to better reflect how colors actually appear to people, improving consistency between displays that use different technologies.

Apple is also working with the International Commission on Illumination (CIE) to establish this as a potential industry-wide standard. Ultimately, the goal is to make color reproduction more consistent across modern displays, ensuring that what we see is closer to what was originally intended.

While this may not directly affect the average consumer very much (most people don't own calibrated displays or even notice minor color tints), it can improve factory display calibration and help preserve creative intent. This matters not only for content being produced today, but also for future generations viewing that content on newer display technologies.

### Citations

> Markdown doesn't have great support for hanging indents

- literal: Apple Inc, “Display Color Calibration With Apple CMF 2026 Technology Overview,” Technical report, Sept. 2026. Available: https://www.apple.com/iphone/pdf/Display_Color_Calibration_with_Apple_CMF_Tech_Overview_SEPT_2026.pdf
- Labs Web Team, “Apple CMF 2026 and Studio Display XDR Test Results | LTT Labs,” LTT Labs. https://www.lttlabs.com/articles/2026/04/11/apple-studio-display-xdr-display-testing-results.
