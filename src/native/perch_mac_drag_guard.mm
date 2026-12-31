#include <node_api.h>
#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#import <objc/runtime.h>
#include <dlfcn.h>
#include <math.h>
#include <stdint.h>
#include <atomic>
#include <chrono>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

static __weak NSWindow *g_guardedWin = nil;
static __weak NSView *g_htmlFsView = nil;
static NSAutoresizingMaskOptions g_savedFsMask = NSViewNotSizable;
static CGFloat g_maxTopY = 28.0;

static void (*g_origSetFrame2)(id, SEL, NSRect, BOOL) = nullptr;
static void (*g_origSetFrame3)(id, SEL, NSRect, BOOL, BOOL) = nullptr;
static void (*g_origSetFrameOrigin)(id, SEL, NSPoint) = nullptr;
static id g_fsResizeObs = nil;

static void syncHtmlFsViewFrame(NSWindow *win) {
  if (!win || win != g_guardedWin) return;
  NSView *fsView = g_htmlFsView;
  NSView *cv = [win contentView];
  if (!fsView || !cv || [fsView superview] != cv) return;
  NSRect b = [cv bounds];
  if (b.size.width > 0 && b.size.height > 0 && !NSEqualRects([fsView frame], b)) {
    [fsView setFrame:b];
  }
}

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
  if (self == g_guardedWin) syncHtmlFsViewFrame((NSWindow *)self);
}

static void swizzled_setFrame3(id self, SEL _cmd, NSRect frameRect, BOOL displayFlag, BOOL animateFlag) {
  if (g_origSetFrame3) g_origSetFrame3(self, _cmd, frameRect, displayFlag, animateFlag);
  if (self == g_guardedWin) syncHtmlFsViewFrame((NSWindow *)self);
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
  g_htmlFsView = nil;
  [nsWin setMovableByWindowBackground:NO];

  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    Class cls = [nsWin class];
    swizzleOnClass(cls, @selector(setFrame:display:), (IMP)swizzled_setFrame2, (IMP *)&g_origSetFrame2);
    swizzleOnClass(cls, @selector(setFrame:display:animate:), (IMP)swizzled_setFrame3, (IMP *)&g_origSetFrame3);
    swizzleOnClass(cls, @selector(setFrameOrigin:), (IMP)swizzled_setFrameOrigin, (IMP *)&g_origSetFrameOrigin);
  });
  if (g_fsResizeObs) {
    [[NSNotificationCenter defaultCenter] removeObserver:g_fsResizeObs];
    g_fsResizeObs = nil;
  }
  g_fsResizeObs = [[NSNotificationCenter defaultCenter] addObserverForName:NSWindowDidResizeNotification
    object:nsWin queue:nil usingBlock:^(NSNotification *note) {
      syncHtmlFsViewFrame((NSWindow *)[note object]);
    }];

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

// ============================================================================
// Legacy AppKit NSEventMaskSwipe monitor (used when Three-Finger Drag is OFF)
// ============================================================================
static id g_swipeMonitor = nil;
static napi_threadsafe_function g_swipeTsfn = nullptr;

static void callSwipeJs(napi_env env, napi_value js_cb, void *context, void *data) {
  (void)context;
  int dirCode = (int)(intptr_t)data;
  if (env != nullptr && js_cb != nullptr) {
    napi_value undef, arg;
    napi_get_undefined(env, &undef);
    napi_create_string_utf8(env, dirCode > 0 ? "right" : "left", NAPI_AUTO_LENGTH, &arg);
    napi_call_function(env, undef, js_cb, 1, &arg, nullptr);
  }
}

static napi_value InstallSwipeMonitor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value ret;
  if (argc < 1) { napi_get_boolean(env, false, &ret); return ret; }

  napi_valuetype vtype = napi_undefined;
  napi_typeof(env, args[0], &vtype);
  if (vtype != napi_function) { napi_get_boolean(env, false, &ret); return ret; }

  if (g_swipeMonitor != nil) {
    [NSEvent removeMonitor:g_swipeMonitor];
    g_swipeMonitor = nil;
  }
  if (g_swipeTsfn != nullptr) {
    napi_release_threadsafe_function(g_swipeTsfn, napi_tsfn_abort);
    g_swipeTsfn = nullptr;
  }

  napi_value resourceName;
  napi_create_string_utf8(env, "panvo_swipe_monitor", NAPI_AUTO_LENGTH, &resourceName);
  if (napi_create_threadsafe_function(env, args[0], nullptr, resourceName, 0, 1, nullptr, nullptr, nullptr, callSwipeJs, &g_swipeTsfn) != napi_ok) {
    g_swipeTsfn = nullptr;
    napi_get_boolean(env, false, &ret);
    return ret;
  }
  napi_unref_threadsafe_function(env, g_swipeTsfn);

  g_swipeMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskSwipe handler:^NSEvent *(NSEvent *event) {
    if (event != nil && g_swipeTsfn != nullptr && g_guardedWin != nil) {
      NSWindow *evWin = [event window];
      if (evWin == nil || evWin == g_guardedWin) {
        CGFloat dx = [event deltaX];
        CGFloat dy = [event deltaY];
        if (dx != 0.0 && fabs(dx) >= fabs(dy)) {
          // AppKit NSEvent swipe: deltaX > 0 = swipe left, deltaX < 0 = swipe right
          int dirCode = (dx < 0.0) ? 1 : -1;
          napi_call_threadsafe_function(g_swipeTsfn, (void *)(intptr_t)dirCode, napi_tsfn_nonblocking);
        }
      }
    }
    return event;
  }];

  napi_get_boolean(env, g_swipeMonitor != nil, &ret);
  return ret;
}

static napi_value UninstallSwipeMonitor(napi_env env, napi_callback_info info) {
  (void)info;
  if (g_swipeMonitor != nil) {
    [NSEvent removeMonitor:g_swipeMonitor];
    g_swipeMonitor = nil;
  }
  if (g_swipeTsfn != nullptr) {
    napi_release_threadsafe_function(g_swipeTsfn, napi_tsfn_abort);
    g_swipeTsfn = nullptr;
  }
  napi_value ret;
  napi_get_boolean(env, true, &ret);
  return ret;
}

// ============================================================================
// Native MultitouchSupport.framework + CGEventTap Three-Finger Scrub Engine
// ============================================================================
struct MTPoint {
  float x;
  float y;
};

struct MTVector {
  MTPoint position;
  MTPoint velocity;
};

struct MTTouch {
  int frame;
  double timestamp;
  int pathIndex;
  uint32_t state;
  int fingerID;
  int handID;
  MTVector normalizedVector;
  float total;
  float field9;
  float angle;
  float majorAxis;
  float minorAxis;
  MTVector absoluteVector;
  int field14;
  int field15;
  float density;
};

using MTDeviceRef = void *;
using MTContactCallbackFn = int (*)(MTDeviceRef device, MTTouch *touches, int numTouches, double timestamp, int frame);
using MTDeviceCreateListFn = CFArrayRef (*)(void);
using MTRegisterContactFrameCallbackFn = void (*)(MTDeviceRef device, MTContactCallbackFn callback);
using MTUnregisterContactFrameCallbackFn = void (*)(MTDeviceRef device, MTContactCallbackFn callback);
using MTDeviceStartFn = void (*)(MTDeviceRef device, int mode);
using MTDeviceStopFn = void (*)(MTDeviceRef device);

struct MtEventPayload {
  const char *phase;
  int step;
};

static int64_t nowMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
    std::chrono::steady_clock::now().time_since_epoch()
  ).count();
}

static std::mutex g_mtMutex;
static void *g_mtLib = nullptr;
static MTDeviceCreateListFn g_MTDeviceCreateList = nullptr;
static MTRegisterContactFrameCallbackFn g_MTRegisterContactFrameCallback = nullptr;
static MTUnregisterContactFrameCallbackFn g_MTUnregisterContactFrameCallback = nullptr;
static MTDeviceStartFn g_MTDeviceStart = nullptr;
static MTDeviceStopFn g_MTDeviceStop = nullptr;
static std::vector<MTDeviceRef> g_mtDevices;

static napi_threadsafe_function g_mtTsfn = nullptr;
static std::atomic<bool> g_mtInstalled{false};
static std::atomic<bool> g_mtFocused{true};
static std::atomic<bool> g_mtEnabled{true};
static std::atomic<bool> g_mtTextCursor{false};
static std::atomic<bool> g_mtSuppressDrag{false};
static std::atomic<int64_t> g_mtSuppressUntilMs{0};

static std::atomic<CFMachPortRef> g_eventTap{nullptr};
static std::atomic<CFRunLoopRef> g_tapRunLoop{nullptr};
static std::thread g_tapThread;
static std::atomic<bool> g_tapThreadRunning{false};

enum MtState {
  MT_IDLE = 0,
  MT_ARMED = 1,
  MT_SCRUBBING = 2,
  MT_IGNORED = 3,
};

static MtState g_mtState = MT_IDLE;
static float g_mtStartX = 0.0f;
static float g_mtStartY = 0.0f;
static int g_mtLastStep = 0;
static int64_t g_mtCooldownUntilMs = 0;

static constexpr float MT_OPEN_MIN = 0.042f;
static constexpr float MT_STEP_UNIT = 0.135f;
static constexpr float MT_VERT_ABORT = 0.048f;
// macOS 三指拖移抬手后约 400–500ms 才发送 LeftMouseUp；尾部屏蔽需覆盖该窗口避免误点网页卡片
static constexpr int64_t MT_SUPPRESS_TAIL_MS = 550;
static constexpr int64_t MT_COOLDOWN_MS = 160;

static void callMtJs(napi_env env, napi_value js_cb, void *context, void *data) {
  (void)context;
  MtEventPayload *payload = reinterpret_cast<MtEventPayload *>(data);
  if (!payload) return;
  if (env != nullptr && js_cb != nullptr) {
    napi_value undef, obj, vPhase, vStep;
    napi_get_undefined(env, &undef);
    napi_create_object(env, &obj);
    napi_create_string_utf8(env, payload->phase, NAPI_AUTO_LENGTH, &vPhase);
    napi_create_int32(env, payload->step, &vStep);
    napi_set_named_property(env, obj, "phase", vPhase);
    napi_set_named_property(env, obj, "step", vStep);
    napi_call_function(env, undef, js_cb, 1, &obj, nullptr);
  }
  delete payload;
}

static void emitMtEvent(const char *phase, int step) {
  napi_threadsafe_function tsfn = g_mtTsfn;
  if (tsfn == nullptr) return;
  MtEventPayload *payload = new MtEventPayload{phase, step};
  if (napi_call_threadsafe_function(tsfn, payload, napi_tsfn_nonblocking) != napi_ok) {
    delete payload;
  }
}

static int computeMtStep(float dx) {
  float ax = fabsf(dx);
  if (ax < MT_OPEN_MIN) return 0;
  int mag = (int)floorf((ax - MT_OPEN_MIN) / MT_STEP_UNIT) + 1;
  return dx > 0.0f ? mag : -mag;
}

static int mtContactCallback(MTDeviceRef device, MTTouch *touches, int numTouches, double timestamp, int frame) {
  (void)device;
  (void)timestamp;
  (void)frame;

  if (!g_mtInstalled.load(std::memory_order_relaxed)) return 0;

  bool canAct = g_mtFocused.load(std::memory_order_relaxed) && g_mtEnabled.load(std::memory_order_relaxed);
  int64_t now = nowMs();

  // MTTouch state: 3=makeTouch, 4=touching (5=breakTouch, 6=lingerInRange, 7=outOfRange are ignored for instant lift detection)
  int activeCount = 0;
  float sumX = 0.0f;
  float sumY = 0.0f;
  if (touches != nullptr && numTouches > 0) {
    for (int i = 0; i < numTouches; i++) {
      uint32_t st = touches[i].state;
      if (st == 3 || st == 4) {
        activeCount++;
        sumX += touches[i].normalizedVector.position.x;
        sumY += touches[i].normalizedVector.position.y;
      }
    }
  }

  float cx = activeCount > 0 ? (sumX / (float)activeCount) : 0.0f;
  float cy = activeCount > 0 ? (sumY / (float)activeCount) : 0.0f;

  if (g_mtState == MT_SCRUBBING) {
    if (!canAct) {
      g_mtState = MT_IDLE;
      g_mtSuppressDrag.store(false, std::memory_order_release);
      emitMtEvent("cancel", 0);
      return 0;
    }
    if (activeCount <= 1) {
      g_mtState = MT_IDLE;
      g_mtLastStep = 0;
      g_mtSuppressDrag.store(false, std::memory_order_release);
      g_mtSuppressUntilMs.store(now + MT_SUPPRESS_TAIL_MS, std::memory_order_release);
      g_mtCooldownUntilMs = now + MT_COOLDOWN_MS;
      emitMtEvent("commit", 0);
      return 0;
    }
    if (activeCount >= 4) {
      g_mtState = MT_IDLE;
      g_mtLastStep = 0;
      g_mtSuppressDrag.store(false, std::memory_order_release);
      g_mtSuppressUntilMs.store(now + MT_SUPPRESS_TAIL_MS, std::memory_order_release);
      g_mtCooldownUntilMs = now + MT_COOLDOWN_MS;
      emitMtEvent("cancel", 0);
      return 0;
    }
    if (activeCount == 3) {
      float dx = cx - g_mtStartX;
      int step = computeMtStep(dx);
      if (step != g_mtLastStep) {
        g_mtLastStep = step;
        emitMtEvent("move", step);
      }
    }
    return 0;
  }

  if (!canAct || now < g_mtCooldownUntilMs) {
    if (g_mtState != MT_IDLE) {
      g_mtState = MT_IDLE;
      g_mtSuppressDrag.store(false, std::memory_order_release);
    }
    return 0;
  }

  if (g_mtState == MT_IGNORED) {
    if (activeCount <= 1) {
      g_mtState = MT_IDLE;
    }
    return 0;
  }

  if (g_mtState == MT_IDLE) {
    if (activeCount == 3) {
      // 光标位于可选文字/输入框（I-Beam）上时，放行给 macOS 系统三指拖移选字，不拦截且不触发窗口切换
      if (g_mtTextCursor.load(std::memory_order_acquire)) {
        g_mtState = MT_IGNORED;
        g_mtSuppressDrag.store(false, std::memory_order_release);
        return 0;
      }
      g_mtState = MT_ARMED;
      g_mtStartX = cx;
      g_mtStartY = cy;
      g_mtLastStep = 0;
      // 进入三指判定阶段立即拦截 LeftMouseDown/Dragged，避免网页 WebContentsView 在越过 MT_OPEN_MIN 前收到悬空按下事件
      g_mtSuppressDrag.store(true, std::memory_order_release);
    }
    return 0;
  }

  // MT_ARMED
  if (activeCount != 3) {
    g_mtState = MT_IDLE;
    g_mtSuppressDrag.store(false, std::memory_order_release);
    return 0;
  }

  float dx = cx - g_mtStartX;
  float dy = cy - g_mtStartY;
  float ax = fabsf(dx);
  float ay = fabsf(dy);

  if (ay >= MT_VERT_ABORT && ay > ax) {
    g_mtState = MT_IDLE;
    g_mtSuppressDrag.store(false, std::memory_order_release);
    return 0;
  }

  if (ax >= MT_OPEN_MIN && ax > ay * 1.25f) {
    g_mtState = MT_SCRUBBING;
    g_mtSuppressDrag.store(true, std::memory_order_release);
    int step = computeMtStep(dx);
    g_mtLastStep = step;
    emitMtEvent("start", step);
  }
  return 0;
}

static CGEventRef eventTapCallback(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *refcon) {
  (void)proxy;
  (void)refcon;

  if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
    CFMachPortRef tap = g_eventTap.load(std::memory_order_relaxed);
    if (tap != nullptr) {
      CGEventTapEnable(tap, true);
    }
    return event;
  }

  if (g_mtSuppressDrag.load(std::memory_order_acquire) || nowMs() < g_mtSuppressUntilMs.load(std::memory_order_acquire)) {
    return nullptr;
  }

  return event;
}

static bool startEventTapThread() {
  if (g_tapThreadRunning.load()) return g_eventTap.load() != nullptr;
  if (!AXIsProcessTrusted()) return false;

  std::atomic<bool> ready{false};
  std::atomic<bool> ok{false};

  g_tapThreadRunning.store(true);
  g_tapThread = std::thread([&ready, &ok]() {
    CGEventMask mask =
      CGEventMaskBit(kCGEventLeftMouseDown) |
      CGEventMaskBit(kCGEventLeftMouseDragged) |
      CGEventMaskBit(kCGEventLeftMouseUp);

    CFMachPortRef tap = CGEventTapCreate(
      kCGSessionEventTap,
      kCGHeadInsertEventTap,
      kCGEventTapOptionDefault,
      mask,
      eventTapCallback,
      nullptr
    );
    if (!tap) {
      ok.store(false);
      ready.store(true);
      g_tapThreadRunning.store(false);
      return;
    }

    CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0);
    CFRunLoopRef rl = CFRunLoopGetCurrent();
    CFRunLoopAddSource(rl, source, kCFRunLoopCommonModes);
    CGEventTapEnable(tap, true);

    g_eventTap.store(tap);
    g_tapRunLoop.store(rl);
    ok.store(true);
    ready.store(true);

    CFRunLoopRun();

    CGEventTapEnable(tap, false);
    CFRunLoopRemoveSource(rl, source, kCFRunLoopCommonModes);
    CFRelease(source);
    CFRelease(tap);
    g_eventTap.store(nullptr);
    g_tapRunLoop.store(nullptr);
    g_tapThreadRunning.store(false);
  });

  while (!ready.load()) {
    std::this_thread::sleep_for(std::chrono::milliseconds(5));
  }

  if (!ok.load() && g_tapThread.joinable()) {
    g_tapThread.join();
  }
  return ok.load();
}

static void stopEventTapThread() {
  CFRunLoopRef rl = g_tapRunLoop.load();
  if (rl != nullptr) {
    CFRunLoopStop(rl);
  }
  if (g_tapThread.joinable()) {
    g_tapThread.join();
  }
}

static bool loadMultitouchSymbols() {
  if (g_mtLib != nullptr) return true;
  g_mtLib = dlopen("/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport", RTLD_LAZY);
  if (!g_mtLib) return false;
  g_MTDeviceCreateList = (MTDeviceCreateListFn)dlsym(g_mtLib, "MTDeviceCreateList");
  g_MTRegisterContactFrameCallback = (MTRegisterContactFrameCallbackFn)dlsym(g_mtLib, "MTRegisterContactFrameCallback");
  g_MTUnregisterContactFrameCallback = (MTUnregisterContactFrameCallbackFn)dlsym(g_mtLib, "MTUnregisterContactFrameCallback");
  g_MTDeviceStart = (MTDeviceStartFn)dlsym(g_mtLib, "MTDeviceStart");
  g_MTDeviceStop = (MTDeviceStopFn)dlsym(g_mtLib, "MTDeviceStop");
  if (!g_MTDeviceCreateList || !g_MTRegisterContactFrameCallback || !g_MTDeviceStart || !g_MTDeviceStop) {
    return false;
  }
  return true;
}

static void stopMtDevices() {
  for (MTDeviceRef dev : g_mtDevices) {
    if (!dev) continue;
    if (g_MTUnregisterContactFrameCallback) g_MTUnregisterContactFrameCallback(dev, mtContactCallback);
    if (g_MTDeviceStop) g_MTDeviceStop(dev);
    CFRelease((CFTypeRef)dev);
  }
  g_mtDevices.clear();
}

static void uninstallMtLocked() {
  g_mtInstalled.store(false);
  g_mtSuppressDrag.store(false);
  g_mtSuppressUntilMs.store(0);
  g_mtState = MT_IDLE;
  g_mtLastStep = 0;
  stopMtDevices();
  stopEventTapThread();
  if (g_mtTsfn != nullptr) {
    napi_release_threadsafe_function(g_mtTsfn, napi_tsfn_abort);
    g_mtTsfn = nullptr;
  }
}

static napi_value CheckAccessibility(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  bool prompt = false;
  if (argc >= 1) napi_get_value_bool(env, args[0], &prompt);

  bool trusted = false;
  if (prompt) {
    NSDictionary *opts = @{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES};
    trusted = AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)opts);
  } else {
    trusted = AXIsProcessTrusted();
  }

  napi_value ret;
  napi_get_boolean(env, trusted, &ret);
  return ret;
}

static napi_value InstallMtSwipeMonitor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_value res;
  napi_create_object(env, &res);

  bool mtOk = false;
  bool tapOk = false;
  bool trusted = AXIsProcessTrusted();

  if (argc >= 1) {
    napi_valuetype vtype = napi_undefined;
    napi_typeof(env, args[0], &vtype);
    if (vtype == napi_function) {
      std::lock_guard<std::mutex> lock(g_mtMutex);
      uninstallMtLocked();

      napi_value resourceName;
      napi_create_string_utf8(env, "panvo_mt_swipe_monitor", NAPI_AUTO_LENGTH, &resourceName);
      if (napi_create_threadsafe_function(env, args[0], nullptr, resourceName, 0, 1, nullptr, nullptr, nullptr, callMtJs, &g_mtTsfn) == napi_ok) {
        napi_unref_threadsafe_function(env, g_mtTsfn);

        if (loadMultitouchSymbols()) {
          CFArrayRef list = g_MTDeviceCreateList();
          if (list != nullptr) {
            CFIndex count = CFArrayGetCount(list);
            for (CFIndex i = 0; i < count; i++) {
              MTDeviceRef dev = (MTDeviceRef)CFArrayGetValueAtIndex(list, i);
              if (!dev) continue;
              CFRetain((CFTypeRef)dev);
              g_MTRegisterContactFrameCallback(dev, mtContactCallback);
              g_MTDeviceStart(dev, 0);
              g_mtDevices.push_back(dev);
            }
            CFRelease(list);
          }
          mtOk = !g_mtDevices.empty();
          if (mtOk) {
            g_mtInstalled.store(true);
            tapOk = startEventTapThread();
          }
        }
      }
    }
  }

  napi_value vMtOk, vTapOk, vTrusted;
  napi_get_boolean(env, mtOk, &vMtOk);
  napi_get_boolean(env, tapOk, &vTapOk);
  napi_get_boolean(env, trusted, &vTrusted);
  napi_set_named_property(env, res, "mtOk", vMtOk);
  napi_set_named_property(env, res, "tapOk", vTapOk);
  napi_set_named_property(env, res, "trusted", vTrusted);
  return res;
}

static napi_value SetMtSwipeState(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc >= 1) {
    bool focused = true;
    if (napi_get_value_bool(env, args[0], &focused) == napi_ok) {
      g_mtFocused.store(focused, std::memory_order_release);
      if (!focused) {
        g_mtSuppressDrag.store(false, std::memory_order_release);
        g_mtState = MT_IDLE;
      }
    }
  }
  if (argc >= 2) {
    bool enabled = true;
    if (napi_get_value_bool(env, args[1], &enabled) == napi_ok) {
      g_mtEnabled.store(enabled, std::memory_order_release);
      if (!enabled) {
        g_mtSuppressDrag.store(false, std::memory_order_release);
        g_mtState = MT_IDLE;
      }
    }
  }

  napi_value ret;
  napi_get_boolean(env, true, &ret);
  return ret;
}

static napi_value SetMtTextCursor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc >= 1) {
    bool isText = false;
    if (napi_get_value_bool(env, args[0], &isText) == napi_ok) {
      g_mtTextCursor.store(isText, std::memory_order_release);
    }
  }

  napi_value ret;
  napi_get_boolean(env, true, &ret);
  return ret;
}

static napi_value UninstallMtSwipeMonitor(napi_env env, napi_callback_info info) {
  (void)info;
  std::lock_guard<std::mutex> lock(g_mtMutex);
  uninstallMtLocked();
  napi_value ret;
  napi_get_boolean(env, true, &ret);
  return ret;
}

static napi_value SetHtmlFsAutoResize(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  bool enable = false;
  if (argc >= 1) napi_get_value_bool(env, args[0], &enable);

  NSWindow *nsWin = g_guardedWin;
  bool ok = false;
  if (nsWin) {
    NSView *cv = [nsWin contentView];
    if (!enable) {
      NSView *prev = g_htmlFsView;
      if (prev) {
        [prev setAutoresizingMask:g_savedFsMask];
        g_htmlFsView = nil;
      }
      ok = true;
    } else if (cv) {
      NSView *prev = g_htmlFsView;
      if (prev) {
        [prev setAutoresizingMask:g_savedFsMask];
        g_htmlFsView = nil;
      }
      NSArray<NSView *> *subs = [cv subviews];
      NSRect cb = [cv bounds];
      NSView *target = nil;
      // Pick the topmost visible full-sized subview (skipping small floating orbs/overlays).
      for (NSInteger i = (NSInteger)subs.count - 1; i >= 0; i--) {
        NSView *sub = subs[i];
        if ([sub isHidden]) continue;
        NSRect sf = [sub frame];
        if (sf.size.width >= cb.size.width * 0.8 && sf.size.height >= cb.size.height * 0.8) {
          target = sub;
          break;
        }
      }
      if (target) {
        g_savedFsMask = [target autoresizingMask];
        g_htmlFsView = target;
        [cv setAutoresizesSubviews:YES];
        [target setAutoresizingMask:(NSViewWidthSizable | NSViewHeightSizable)];
        [target setAutoresizesSubviews:YES];
        [target setFrame:cb];
        ok = true;
      }
    }
  }

  napi_value ret;
  napi_get_boolean(env, ok, &ret);
  return ret;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value fn;
  napi_create_function(env, "install", NAPI_AUTO_LENGTH, Install, nullptr, &fn);
  napi_set_named_property(env, exports, "install", fn);
  napi_value fnFlags;
  napi_create_function(env, "getModifierFlags", NAPI_AUTO_LENGTH, GetModifierFlags, nullptr, &fnFlags);
  napi_set_named_property(env, exports, "getModifierFlags", fnFlags);
  napi_value fnSwipeOn;
  napi_create_function(env, "installSwipeMonitor", NAPI_AUTO_LENGTH, InstallSwipeMonitor, nullptr, &fnSwipeOn);
  napi_set_named_property(env, exports, "installSwipeMonitor", fnSwipeOn);
  napi_value fnSwipeOff;
  napi_create_function(env, "uninstallSwipeMonitor", NAPI_AUTO_LENGTH, UninstallSwipeMonitor, nullptr, &fnSwipeOff);
  napi_set_named_property(env, exports, "uninstallSwipeMonitor", fnSwipeOff);
  napi_value fnMtOn;
  napi_create_function(env, "installMtSwipeMonitor", NAPI_AUTO_LENGTH, InstallMtSwipeMonitor, nullptr, &fnMtOn);
  napi_set_named_property(env, exports, "installMtSwipeMonitor", fnMtOn);
  napi_value fnMtState;
  napi_create_function(env, "setMtSwipeState", NAPI_AUTO_LENGTH, SetMtSwipeState, nullptr, &fnMtState);
  napi_set_named_property(env, exports, "setMtSwipeState", fnMtState);
  napi_value fnMtTextCursor;
  napi_create_function(env, "setMtTextCursor", NAPI_AUTO_LENGTH, SetMtTextCursor, nullptr, &fnMtTextCursor);
  napi_set_named_property(env, exports, "setMtTextCursor", fnMtTextCursor);
  napi_value fnMtOff;
  napi_create_function(env, "uninstallMtSwipeMonitor", NAPI_AUTO_LENGTH, UninstallMtSwipeMonitor, nullptr, &fnMtOff);
  napi_set_named_property(env, exports, "uninstallMtSwipeMonitor", fnMtOff);
  napi_value fnAx;
  napi_create_function(env, "checkAccessibility", NAPI_AUTO_LENGTH, CheckAccessibility, nullptr, &fnAx);
  napi_set_named_property(env, exports, "checkAccessibility", fnAx);
  napi_value fnHtmlFs;
  napi_create_function(env, "setHtmlFsAutoResize", NAPI_AUTO_LENGTH, SetHtmlFsAutoResize, nullptr, &fnHtmlFs);
  napi_set_named_property(env, exports, "setHtmlFsAutoResize", fnHtmlFs);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
