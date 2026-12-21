#import <Metal/Metal.h>

#if __MAC_OS_X_VERSION_MAX_ALLOWED < 150000
#error "h3.c requires a macOS 15 or newer SDK for MTLCompileOptions.mathMode"
#elif __MAC_OS_X_VERSION_MAX_ALLOWED < 260000
static const MTLGPUFamily MTLGPUFamilyMetal4 = (MTLGPUFamily)5002;
#endif
