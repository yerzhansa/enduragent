#pragma once

#include <windows.h>

#include <cstddef>
#include <cstdint>
#include <type_traits>

// Node ships no headers in its Windows download, so the few calls used here are declared by hand
// from the stable Node-API. They are looked up in the host program because the module runs inside
// Enduragent.exe, and an import library would bind it to node.exe.
namespace enduragent::node {

using Env = struct EnvHandle*;
using Value = struct ValueHandle*;
using CallbackInfo = struct CallbackInfoHandle*;
using ThreadsafeFunction = struct ThreadsafeFunctionHandle*;

using Callback = Value (*)(Env env, CallbackInfo info);
using Finalizer = void (*)(Env env, void* data, void* hint);
using CallJs = void (*)(Env env, Value callback, void* context, void* data);

using Status = int;
inline constexpr Status kOk = 0;
inline constexpr int kExternalType = 8;
inline constexpr int kReleaseThreadsafeFunction = 0;
inline constexpr int kNonblockingCall = 0;
inline constexpr size_t kAutoLength = SIZE_MAX;
inline constexpr int32_t kModuleApiVersion = 9;

#define ENDURAGENT_NODE_API(X)                                                                     \
  X(napi_call_function, Status(Env, Value, Value, size_t, const Value*, Value*))                   \
  X(napi_call_threadsafe_function, Status(ThreadsafeFunction, void*, int))                         \
  X(napi_create_array_with_length, Status(Env, size_t, Value*))                                    \
  X(napi_create_double, Status(Env, double, Value*))                                               \
  X(napi_create_external, Status(Env, void*, Finalizer, void*, Value*))                            \
  X(napi_create_function, Status(Env, const char*, size_t, Callback, void*, Value*))               \
  X(napi_create_object, Status(Env, Value*))                                                       \
  X(napi_create_string_utf16, Status(Env, const char16_t*, size_t, Value*))                        \
  X(napi_create_string_utf8, Status(Env, const char*, size_t, Value*))                             \
  X(napi_create_threadsafe_function,                                                               \
    Status(Env, Value, Value, Value, size_t, size_t, void*, Finalizer, void*, CallJs,              \
           ThreadsafeFunction*))                                                                   \
  X(napi_get_boolean, Status(Env, bool, Value*))                                                   \
  X(napi_get_buffer_info, Status(Env, Value, void**, size_t*))                                     \
  X(napi_get_cb_info, Status(Env, CallbackInfo, size_t*, Value*, Value*, void**))                  \
  X(napi_get_undefined, Status(Env, Value*))                                                       \
  X(napi_get_value_external, Status(Env, Value, void**))                                           \
  X(napi_get_value_string_utf16, Status(Env, Value, char16_t*, size_t, size_t*))                   \
  X(napi_release_threadsafe_function, Status(ThreadsafeFunction, int))                             \
  X(napi_set_element, Status(Env, Value, uint32_t, Value))                                         \
  X(napi_set_named_property, Status(Env, Value, const char*, Value))                               \
  X(napi_typeof, Status(Env, Value, int*))

struct Api {
#define ENDURAGENT_DECLARE(name, signature) std::add_pointer_t<signature> name = nullptr;
  ENDURAGENT_NODE_API(ENDURAGENT_DECLARE)
#undef ENDURAGENT_DECLARE

  bool Load() {
    const HMODULE host = GetModuleHandleW(nullptr);
    bool complete = host != nullptr;
#define ENDURAGENT_RESOLVE(name, signature)                                                        \
  name = reinterpret_cast<std::add_pointer_t<signature>>(                                          \
      reinterpret_cast<void*>(GetProcAddress(host, #name)));                                       \
  complete = complete && name != nullptr;
    ENDURAGENT_NODE_API(ENDURAGENT_RESOLVE)
#undef ENDURAGENT_RESOLVE
    return complete;
  }
};

}  // namespace enduragent::node
