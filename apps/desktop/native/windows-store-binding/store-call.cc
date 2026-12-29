#include "store-call.h"

#include <utility>

namespace enduragent::store {

void StoreCall::Attach(winrt::Windows::Foundation::IAsyncInfo const& running) {
  const std::lock_guard lock(mutex_);
  if (!finished_) running_ = running;
}

void StoreCall::Report(Progress progress) {
  const std::lock_guard lock(mutex_);
  if (!finished_) Send(std::move(progress));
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

void StoreCall::Cancel() {
  winrt::Windows::Foundation::IAsyncInfo running{nullptr};
  {
    const std::lock_guard lock(mutex_);
    if (finished_) return;
    running = running_;
  }
  if (running == nullptr) {
    Finish(Canceled{});
    return;
  }
  // Windows can finish the call inside Cancel, so the lock is free here.
  running.Cancel();
}

void StoreCall::Send(Event event) {
  if (listener_ == nullptr) return;
  auto message = std::make_unique<Event>(std::move(event));
  const node::Status status =
      api_.napi_call_threadsafe_function(listener_, message.get(), node::kNonblockingCall);
  if (status == node::kOk) {
    message.release();
  } else {
    // JavaScript is shutting down. Node has taken the listener back.
    listener_ = nullptr;
  }
}

}  // namespace enduragent::store
