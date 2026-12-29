#include "store-call.h"

#include <shobjidl_core.h>
#include <winrt/Windows.ApplicationModel.h>

#include <cstring>
#include <functional>
#include <iterator>
#include <string_view>
#include <type_traits>
#include <utility>

#include "node-api.h"

namespace {

using enduragent::node::Api;
using enduragent::node::CallbackInfo;
using enduragent::node::Env;
using enduragent::node::kAutoLength;
using enduragent::node::kExternalType;
using enduragent::node::kModuleApiVersion;
using enduragent::node::kOk;
using enduragent::node::ThreadsafeFunction;
using enduragent::node::Value;
using namespace enduragent::store;
using winrt::Windows::Foundation::IAsyncOperationWithProgress;
using winrt::Windows::Services::Store::StoreContext;
using winrt::Windows::Services::Store::StorePackageUpdateResult;

using UpdateOperation = IAsyncOperationWithProgress<StorePackageUpdateResult, Progress>;
using StartUpdate = UpdateOperation (*)(StoreContext const&, StoreUpdates const&);

// Only an update may reopen the app, so RESTART_NO_PATCH is the one flag left out.
constexpr DWORD kReopenAfterUpdateOnly = RESTART_NO_CRASH | RESTART_NO_HANG | RESTART_NO_REBOOT;

Api api;

struct Handle {
  virtual ~Handle() = default;
};

struct UpdatesHandle final : Handle {
  explicit UpdatesHandle(StoreUpdates list) : updates(std::move(list)) {}
  StoreUpdates updates;
};

struct CallHandle final : Handle {
  explicit CallHandle(std::shared_ptr<StoreCall> running) : call(std::move(running)) {}
  std::shared_ptr<StoreCall> call;
};

void DeleteHandle(Env, void* data, void*) {
  delete static_cast<Handle*>(data);
}

Value ToExternal(Env env, std::unique_ptr<Handle> handle) {
  Value value = nullptr;
  if (api.napi_create_external(env, handle.get(), DeleteHandle, nullptr, &value) == kOk) {
    handle.release();
  }
  return value;
}

template <typename Expected>
Expected* FromExternal(Env env, Value value) {
  int type = 0;
  void* data = nullptr;
  if (api.napi_typeof(env, value, &type) != kOk || type != kExternalType ||
      api.napi_get_value_external(env, value, &data) != kOk) {
    return nullptr;
  }
  return dynamic_cast<Expected*>(static_cast<Handle*>(data));
}

Value Undefined(Env env) {
  Value value = nullptr;
  api.napi_get_undefined(env, &value);
  return value;
}

Value ToValue(Env env, double number) {
  Value value = nullptr;
  api.napi_create_double(env, number, &value);
  return value;
}

Value ToValue(Env env, bool flag) {
  Value value = nullptr;
  api.napi_get_boolean(env, flag, &value);
  return value;
}

Value ToValue(Env env, const char* text) {
  Value value = nullptr;
  api.napi_create_string_utf8(env, text, kAutoLength, &value);
  return value;
}

Value ToValue(Env env, std::wstring_view text) {
  static_assert(sizeof(wchar_t) == sizeof(char16_t));
  Value value = nullptr;
  api.napi_create_string_utf16(env, reinterpret_cast<const char16_t*>(text.data()), text.size(),
                               &value);
  return value;
}

Value ToValue(Env env, winrt::hresult code) {
  return ToValue(env, static_cast<double>(static_cast<uint32_t>(code.value)));
}

Value NewObject(Env env) {
  Value value = nullptr;
  api.napi_create_object(env, &value);
  return value;
}

void Set(Env env, Value object, const char* name, Value value) {
  api.napi_set_named_property(env, object, name, value);
}

Value ToValue(Env env, UpdateList const& list) {
  Value packages = nullptr;
  api.napi_create_array_with_length(env, list.packages.size(), &packages);
  uint32_t index = 0;
  for (UpdatablePackage const& package : list.packages) {
    const Value entry = NewObject(env);
    Set(env, entry, "packageFamilyName", ToValue(env, std::wstring_view(package.family_name)));
    Set(env, entry, "packageVersion", ToValue(env, std::wstring_view(package.version)));
    Set(env, entry, "mandatory", ToValue(env, package.mandatory));
    api.napi_set_element(env, packages, index++, entry);
  }
  const Value value = NewObject(env);
  Set(env, value, "packages", packages);
  Set(env, value, "handle", ToExternal(env, std::make_unique<UpdatesHandle>(list.updates)));
  return value;
}

Value ToValue(Env env, Progress const& progress) {
  const Value value = NewObject(env);
  Set(env, value, "packageFamilyName", ToValue(env, std::wstring_view(progress.PackageFamilyName)));
  Set(env, value, "packageBytes",
      ToValue(env, static_cast<double>(progress.PackageDownloadSizeInBytes)));
  Set(env, value, "downloadedBytes",
      ToValue(env, static_cast<double>(progress.PackageBytesDownloaded)));
  Set(env, value, "packageProgress", ToValue(env, progress.PackageDownloadProgress));
  Set(env, value, "totalProgress", ToValue(env, progress.TotalDownloadProgress));
  Set(env, value, "state", ToValue(env, static_cast<double>(progress.PackageUpdateState)));
  return value;
}

Value ToValue(Env env, UpdateOutcome const& outcome) {
  Value packages = nullptr;
  api.napi_create_array_with_length(env, outcome.packages.size(), &packages);
  uint32_t index = 0;
  for (Progress const& package : outcome.packages) {
    api.napi_set_element(env, packages, index++, ToValue(env, package));
  }
  const Value value = NewObject(env);
  Set(env, value, "overallState", ToValue(env, static_cast<double>(outcome.overall_state)));
  Set(env, value, "packages", packages);
  return value;
}

Value ToValue(Env env, Event const& event) {
  const Value message = NewObject(env);
  std::visit(
      [env, message](auto const& content) {
        using Content = std::decay_t<decltype(content)>;
        if constexpr (std::is_same_v<Content, Progress>) {
          Set(env, message, "type", ToValue(env, "progress"));
          Set(env, message, "value", ToValue(env, content));
        } else if constexpr (std::is_same_v<Content, Started>) {
          Set(env, message, "type", ToValue(env, "started"));
        } else if constexpr (std::is_same_v<Content, Canceled>) {
          Set(env, message, "type", ToValue(env, "canceled"));
        } else if constexpr (std::is_same_v<Content, Failed>) {
          Set(env, message, "type", ToValue(env, "failed"));
          Set(env, message, "hresult", ToValue(env, content.code));
        } else {
          Set(env, message, "type", ToValue(env, "completed"));
          if constexpr (std::is_same_v<Content, SilentPermission>) {
            Set(env, message, "value", ToValue(env, content.allowed));
          } else {
            Set(env, message, "value", ToValue(env, content));
          }
        }
      },
      event);
  return message;
}

void Deliver(Env env, Value listener, void*, void* data) {
  const std::unique_ptr<Message> message(static_cast<Message*>(data));
  if (env == nullptr || listener == nullptr) return;
  try {
    if (auto const* task = std::get_if<MainThreadTask>(message.get())) {
      (*task)();
      return;
    }
    const Value event = ToValue(env, std::get<Event>(*message));
    api.napi_call_function(env, Undefined(env), listener, 1, &event, nullptr);
  } catch (...) {
  }
}

template <size_t Count>
struct Arguments {
  Value values[Count] = {};

  Arguments(Env env, CallbackInfo info) {
    size_t count = Count;
    api.napi_get_cb_info(env, info, &count, values, nullptr, nullptr);
  }
};

HWND ToWindow(Env env, Value value) {
  void* data = nullptr;
  size_t size = 0;
  HWND window = nullptr;
  if (api.napi_get_buffer_info(env, value, &data, &size) != kOk || size != sizeof(window)) {
    throw winrt::hresult_invalid_argument();
  }
  std::memcpy(&window, data, sizeof(window));
  return window;
}

using StartCall = std::function<void(std::shared_ptr<StoreCall> const&, StoreContext const&)>;

// The first use loads the Store libraries, which blocks for tens of milliseconds, so it happens in
// the background. Microsoft wants the rest on the thread of the owner window.
winrt::fire_and_forget OpenStore(std::shared_ptr<StoreCall> call, HWND owner, StartCall start) {
  try {
    co_await winrt::resume_background();
    const StoreContext context = StoreContext::GetDefault();
    call->RunOnMainThread([call, context, owner, start] {
      if (call->Finished()) return;
      try {
        winrt::check_hresult(context.as<IInitializeWithWindow>()->Initialize(owner));
        start(call, context);
      } catch (...) {
        call->Finish(Failed{winrt::to_hresult()});
      }
    });
  } catch (...) {
    call->Finish(Failed{winrt::to_hresult()});
  }
}

Value Begin(Env env, Value window, Value listener, StartCall start) {
  ThreadsafeFunction function = nullptr;
  if (api.napi_create_threadsafe_function(env, listener, nullptr, ToValue(env, "windows-store"), 0,
                                          1, nullptr, nullptr, nullptr, Deliver,
                                          &function) != kOk) {
    return Undefined(env);
  }
  const auto call = std::make_shared<StoreCall>(api, function);
  try {
    OpenStore(call, ToWindow(env, window), std::move(start));
  } catch (...) {
    call->Finish(Failed{winrt::to_hresult()});
  }
  return ToExternal(env, std::make_unique<CallHandle>(call));
}

UpdateList Describe(StoreUpdates const& updates) {
  UpdateList list{updates, {}};
  for (auto const& update : updates) {
    const auto id = update.Package().Id();
    const auto version = id.Version();
    list.packages.push_back({id.FamilyName(),
                             std::to_wstring(version.Major) + L"." + std::to_wstring(version.Minor) +
                                 L"." + std::to_wstring(version.Build) + L"." +
                                 std::to_wstring(version.Revision),
                             update.Mandatory()});
  }
  return list;
}

Value GetUpdates(Env env, CallbackInfo info) {
  const Arguments<2> arguments(env, info);
  return Begin(env, arguments.values[0], arguments.values[1],
               [](std::shared_ptr<StoreCall> const& call, StoreContext const& context) {
                 FinishWith(call, context.GetAppAndOptionalStorePackageUpdatesAsync(), Describe);
               });
}

// The only Store answer without an asynchronous form, so it is read away from the main thread.
winrt::fire_and_forget ReadSilentPermission(std::shared_ptr<StoreCall> call, StoreContext context) {
  try {
    co_await winrt::resume_background();
    call->Finish(SilentPermission{context.CanSilentlyDownloadStorePackageUpdates()});
  } catch (...) {
    call->Finish(Failed{winrt::to_hresult()});
  }
}

Value CanSilentlyDownload(Env env, CallbackInfo info) {
  const Arguments<2> arguments(env, info);
  return Begin(env, arguments.values[0], arguments.values[1], ReadSilentPermission);
}

UpdateOutcome ReadOutcome(StorePackageUpdateResult const& result) {
  UpdateOutcome outcome{result.OverallState(), {}};
  const auto packages = result.StorePackageUpdateStatuses();
  if (packages == nullptr) throw winrt::hresult_error(E_POINTER);
  for (Progress const& package : packages) outcome.packages.push_back(package);
  return outcome;
}

UpdateOperation StartSilentDownload(StoreContext const& context, StoreUpdates const& updates) {
  return context.TrySilentDownloadStorePackageUpdatesAsync(updates);
}

UpdateOperation StartRequestedDownload(StoreContext const& context, StoreUpdates const& updates) {
  return context.RequestDownloadStorePackageUpdatesAsync(updates);
}

UpdateOperation StartSilentInstall(StoreContext const& context, StoreUpdates const& updates) {
  return context.TrySilentDownloadAndInstallStorePackageUpdatesAsync(updates);
}

UpdateOperation StartRequestedInstall(StoreContext const& context, StoreUpdates const& updates) {
  return context.RequestDownloadAndInstallStorePackageUpdatesAsync(updates);
}

template <StartUpdate Start>
Value Update(Env env, CallbackInfo info) {
  const Arguments<3> arguments(env, info);
  const auto* handle = FromExternal<UpdatesHandle>(env, arguments.values[1]);
  const StoreUpdates updates = handle == nullptr ? StoreUpdates{nullptr} : handle->updates;
  return Begin(env, arguments.values[0], arguments.values[2],
               [updates](std::shared_ptr<StoreCall> const& call, StoreContext const& context) {
                 if (updates == nullptr) throw winrt::hresult_invalid_argument();
                 const UpdateOperation operation = Start(context, updates);
                 operation.Progress([call](UpdateOperation const&, Progress const& progress) {
                   call->Report(progress);
                 });
                 FinishWith(call, operation, ReadOutcome);
               });
}

Value Cancel(Env env, CallbackInfo info) {
  const Arguments<1> arguments(env, info);
  const auto* handle = FromExternal<CallHandle>(env, arguments.values[0]);
  if (handle == nullptr) return ToValue(env, winrt::hresult(E_INVALIDARG));
  try {
    return ToValue(env, winrt::hresult(handle->call->Cancel() ? S_OK : S_FALSE));
  } catch (...) {
    return ToValue(env, winrt::to_hresult());
  }
}

Value RegisterRestart(Env env, CallbackInfo info) {
  const Arguments<1> arguments(env, info);
  char16_t command_line[RESTART_MAX_CMD_LINE + 1] = {};
  size_t length = 0;
  if (api.napi_get_value_string_utf16(env, arguments.values[0], nullptr, 0, &length) != kOk ||
      length >= std::size(command_line) ||
      api.napi_get_value_string_utf16(env, arguments.values[0], command_line,
                                      std::size(command_line), &length) != kOk) {
    return ToValue(env, winrt::hresult(E_INVALIDARG));
  }
  return ToValue(env, winrt::hresult(RegisterApplicationRestart(
                          reinterpret_cast<const wchar_t*>(command_line), kReopenAfterUpdateOnly)));
}

Value UnregisterRestart(Env env, CallbackInfo) {
  return ToValue(env, winrt::hresult(UnregisterApplicationRestart()));
}

// Only the check of the installed package asks this. Windows answers it only inside the process.
Value GetRestartFlags(Env env, CallbackInfo) {
  wchar_t command_line[RESTART_MAX_CMD_LINE + 1] = {};
  DWORD length = static_cast<DWORD>(std::size(command_line));
  DWORD flags = 0;
  const winrt::hresult code(
      GetApplicationRestartSettings(GetCurrentProcess(), command_line, &length, &flags));
  if (code.value != S_OK) return ToValue(env, Event(Failed{code}));
  const Value answer = NewObject(env);
  Set(env, answer, "type", ToValue(env, "completed"));
  Set(env, answer, "value", ToValue(env, static_cast<double>(flags)));
  return answer;
}

}  // namespace

extern "C" __declspec(dllexport) int32_t node_api_module_get_api_version_v1() {
  return kModuleApiVersion;
}

extern "C" __declspec(dllexport) Value napi_register_module_v1(Env env, Value exports) {
  if (!api.Load()) return exports;
  constexpr struct {
    const char* name;
    enduragent::node::Callback callback;
  } functions[] = {
      {"getUpdates", GetUpdates},
      {"canSilentlyDownload", CanSilentlyDownload},
      {"trySilentDownload", Update<StartSilentDownload>},
      {"requestDownload", Update<StartRequestedDownload>},
      {"trySilentDownloadAndInstall", Update<StartSilentInstall>},
      {"requestDownloadAndInstall", Update<StartRequestedInstall>},
      {"cancel", Cancel},
      {"registerRestart", RegisterRestart},
      {"unregisterRestart", UnregisterRestart},
      {"getRestartFlags", GetRestartFlags},
  };
  for (auto const& entry : functions) {
    Value function = nullptr;
    if (api.napi_create_function(env, entry.name, kAutoLength, entry.callback, nullptr,
                                 &function) == kOk) {
      Set(env, exports, entry.name, function);
    }
  }
  return exports;
}
