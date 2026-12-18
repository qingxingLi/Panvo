#include <node_api.h>
#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>

static __weak NSWindow *g_guardedWin = nil;
static CGFloat g_maxTopY = 28.0;

static void (*g_origSetFrame2)(id, SEL, NSRect, BOOL) = nullptr;
static void (*g_origSetFrameOrigin)(id, SEL, NSPoint) = nullptr;

static CGFloat yFromTopForWindow(NSWindow *win) {
  NSPoint pt = [win mouseLocationOutsideOfEventStream];
  return win.frame.size.height - pt.y;
}

static BOOL isExternalAccessibilityCall() {
  NSArray<NSString *> *syms = [NSThread callStackSymbols];
  NSUInteger lim = MIN(syms.count, (NSUInteger)6);
  for (NSUInteger i = 1; i < lim; i++) {
    NSString *s = syms[i];
    if ([s containsString:@"NSAccessibilityEntryPointSetValueForAttribute"] ||
        [s containsString:@"_AXXMIGSetAttributeValue"]) {
      return YES;
    }
  }
  return NO;
}

static BOOL shouldBypassGuard(NSWindow *win) {
  if (!win) return YES;
  if ([win inLiveResize]) return YES;
  if (([win styleMask] & NSWindowStyleMaskFullScreen) != 0) return YES;
  return NO;
}

static void swizzled_setFrame2(id self, SEL _cmd, NSRect frameRect, BOOL displayFlag) {
  if (self == g_guardedWin) {
    NSWindow *w = (NSWindow *)self;
    // 放行全部 macOS 原生绿灯填满/全屏、边缘缩放(inLiveResize)与顶栏拖窗；仅拦截光标在内容区 (y > 28px) 时来自外部辅助功能(如 DynamicNotch 窗口吸附)的强制改框
    if (!shouldBypassGuard(w) && yFromTopForWindow(w) > g_maxTopY && isExternalAccessibilityCall()) {
      return;
    }
  }
  if (g_origSetFrame2) g_origSetFrame2(self, _cmd, frameRect, displayFlag);
}

static void swizzled_setFrameOrigin(id self, SEL _cmd, NSPoint pt) {
  if (self == g_guardedWin) {
    NSWindow *w = (NSWindow *)self;
    if (!shouldBypassGuard(w) && yFromTopForWindow(w) > g_maxTopY && isExternalAccessibilityCall()) {
      return;
    }
  }
  if (g_origSetFrameOrigin) g_origSetFrameOrigin(self, _cmd, pt);
}

static void swizzleOnClass(Class cls, SEL sel, IMP replacement, IMP *outOrig) {
  Method m = class_getInstanceMethod(cls, sel);
  if (!m) return;
  if (class_addMethod(cls, sel, replacement, method_getTypeEncoding(m))) {
    *outOrig = method_getImplementation(m);
  } else {
    *outOrig = method_setImplementation(m, replacement);
  }
}

static napi_value Install(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value ret;
  if (argc < 1) { napi_get_boolean(env, false, &ret); return ret; }

  void *bufData = nullptr;
  size_t bufLen = 0;
  if (napi_get_buffer_info(env, args[0], &bufData, &bufLen) != napi_ok || bufLen < sizeof(void *)) {
    napi_get_boolean(env, false, &ret);
    return ret;
  }

  if (argc >= 2) {
    double maxY = 28.0;
    if (napi_get_value_double(env, args[1], &maxY) == napi_ok && maxY > 0.0) g_maxTopY = (CGFloat)maxY;
  }

  NSView *view = (__bridge NSView *)(*reinterpret_cast<void * const *>(bufData));
  NSWindow *nsWin = view ? [view window] : nil;
  if (!nsWin) { napi_get_boolean(env, false, &ret); return ret; }

  g_guardedWin = nsWin;
  [nsWin setMovableByWindowBackground:NO];

  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    Class cls = [nsWin class];
    swizzleOnClass(cls, @selector(setFrame:display:), (IMP)swizzled_setFrame2, (IMP *)&g_origSetFrame2);
    swizzleOnClass(cls, @selector(setFrameOrigin:), (IMP)swizzled_setFrameOrigin, (IMP *)&g_origSetFrameOrigin);
  });

  napi_get_boolean(env, true, &ret);
  return ret;
}

static napi_value GetModifierFlags(napi_env env, napi_callback_info info) {
  (void)info;
  NSEventModifierFlags flags = [NSEvent modifierFlags];
  napi_value obj;
  napi_create_object(env, &obj);
  napi_value vAlt, vMeta, vCtrl, vShift;
  napi_get_boolean(env, (flags & NSEventModifierFlagOption) != 0, &vAlt);
  napi_get_boolean(env, (flags & NSEventModifierFlagCommand) != 0, &vMeta);
  napi_get_boolean(env, (flags & NSEventModifierFlagControl) != 0, &vCtrl);
  napi_get_boolean(env, (flags & NSEventModifierFlagShift) != 0, &vShift);
  napi_set_named_property(env, obj, "alt", vAlt);
  napi_set_named_property(env, obj, "meta", vMeta);
  napi_set_named_property(env, obj, "control", vCtrl);
  napi_set_named_property(env, obj, "shift", vShift);
  return obj;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value fn;
  napi_create_function(env, "install", NAPI_AUTO_LENGTH, Install, nullptr, &fn);
  napi_set_named_property(env, exports, "install", fn);
  napi_value fnFlags;
  napi_create_function(env, "getModifierFlags", NAPI_AUTO_LENGTH, GetModifierFlags, nullptr, &fnFlags);
  napi_set_named_property(env, exports, "getModifierFlags", fnFlags);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
