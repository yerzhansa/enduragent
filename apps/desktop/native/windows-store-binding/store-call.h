#pragma once

#include <windows.h>

// C++/WinRT can only query classic COM interfaces if this comes before its headers.
#include <unknwn.h>

#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Services.Store.h>

#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <variant>
#include <vector>

#include "node-api.h"

namespace enduragent::store {

using StoreUpdates = winrt::Windows::Foundation::Collections::IVectorView<
    winrt::Windows::Services::Store::StorePackageUpdate>;

struct UpdatablePackage {
  winrt::hstring family_name;
  std::wstring version;
  bool mandatory;
};

struct UpdateList {
  StoreUpdates updates{nullptr};
  std::vector<UpdatablePackage> packages;
};

struct SilentPermission {
  bool allowed;
};

// Windows has the call, so a cancel from now on asks Windows.
struct Started {};

struct Canceled {};

struct Failed {
  winrt::hresult code;
};

using Progress = winrt::Windows::Services::Store::StorePackageUpdateStatus;
using UpdateState = winrt::Windows::Services::Store::StorePackageUpdateState;

// Windows can call the whole update completed although one of its packages failed.
struct UpdateOutcome {
  UpdateState overall_state;
  std::vector<Progress> packages;
};

using Event =
    std::variant<Progress, Started, Canceled, Failed, SilentPermission, UpdateList, UpdateOutcome>;
using MainThreadTask = std::function<void()>;
using Message = std::variant<Event, MainThreadTask>;

// One running Store call. Windows reports from its own threads, and JavaScript may cancel or go
// away at any time, so every report passes through here and nothing is sent after the last one.
class StoreCall {
 public:
  StoreCall(node::Api const& api, node::ThreadsafeFunction listener)
      : api_(api), listener_(listener) {}

  void Attach(winrt::Windows::Foundation::IAsyncInfo const& running);
  void RunOnMainThread(MainThreadTask task);
  void Report(Progress progress);
  void Finish(Event event);
  // Returns whether Windows was asked. A call that Windows has not started ends without it.
  bool Cancel();
  bool Finished();

 private:
  void Send(Message message);

  node::Api const& api_;
  std::mutex mutex_;
  node::ThreadsafeFunction listener_;
  winrt::Windows::Foundation::IAsyncInfo running_{nullptr};
  bool finished_ = false;
};

template <typename Operation, typename Convert>
void FinishWith(std::shared_ptr<StoreCall> const& call, Operation const& operation,
                Convert convert) {
  using winrt::Windows::Foundation::AsyncStatus;
  call->Attach(operation);
  operation.Completed([call, convert](Operation const& ended, AsyncStatus status) {
    try {
      if (status == AsyncStatus::Canceled) {
        call->Finish(Canceled{});
      } else if (status == AsyncStatus::Error) {
        call->Finish(Failed{ended.ErrorCode()});
      } else {
        const auto results = ended.GetResults();
        if (results == nullptr) throw winrt::hresult_error(E_POINTER);
        call->Finish(convert(results));
      }
    } catch (...) {
      call->Finish(Failed{winrt::to_hresult()});
    }
  });
}

}  // namespace enduragent::store
