#include "store-call.h"

#include <utility>

namespace enduragent::store {

void StoreCall::Attach(winrt::Windows::Foundation::IAsyncInfo const& running) {
  const std::lock_guard lock(mutex_);
  if (finished_) return;
  running_ = running;
  Send(Event(Started{}));
}

void StoreCall::RunOnMainThread(MainThreadTask task) {
  const std::lock_guard lock(mutex_);
  if (!finished_) Send(std::move(task));
}

void StoreCall::Report(Progress progress) {
  const std::lock_guard lock(mutex_);
  if (!finished_) Send(Event(std::move(progress)));
}

bool StoreCall::Finished() {
  const std::lock_guard lock(mutex_);
  return finished_;
}

void StoreCall::Finish(Event event) {
  winrt::Windows::Foundation::IAsyncInfo ended{nullptr};
  const std::lock_guard lock(mutex_);
  if (finished_) return;
  finished_ = true;
  std::swap(ended, running_);
  Send(std::move(event));
  if (listener_ != nullptr) {
    api_.napi_release_threadsafe_function(listener_, node::kReleaseThreadsafeFunction);
    listener_ = nullptr;
  }
}

bool StoreCall::Cancel() {
  winrt::Windows::Foundation::IAsyncInfo running{nullptr};
  {
    const std::lock_guard lock(mutex_);
    if (finished_) return false;
    running = running_;
  }
  if (running == nullptr) {
    Finish(Canceled{});
    return false;
  }
  // Windows can finish the call inside Cancel, so the lock is free here.
  running.Cancel();
  return true;
}

void StoreCall::Send(Message message) {
  if (listener_ == nullptr) return;
  auto queued = std::make_unique<Message>(std::move(message));
  const node::Status status =
      api_.napi_call_threadsafe_function(listener_, queued.get(), node::kNonblockingCall);
  if (status == node::kOk) {
    queued.release();
  } else {
    // JavaScript is shutting down. Node has taken the listener back.
    listener_ = nullptr;
  }
}

}  // namespace enduragent::store
