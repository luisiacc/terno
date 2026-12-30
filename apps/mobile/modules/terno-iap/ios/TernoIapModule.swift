import ExpoModulesCore
import StoreKit
import UIKit

/// Plan 372: Terno Pro bought through the App Store, StoreKit 2 and nothing else. JavaScript decides everything (when to
/// buy, what Terno's server said, when to finish); this module only carries StoreKit's words: a transaction is its id and
/// its signed JWS, which Terno's server verifies. A transaction is finished only when JavaScript says so (revision 10).
public final class TernoIapModule: Module {
  /// the transactions handed to JavaScript and not yet finished, by id (finish needs StoreKit's own value)
  private let held = Held()
  private var updates: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("TernoIap")
    Events("onTransaction")

    // Transaction.updates is followed only while the app's root listens (a renewal, Ask to Buy approved, another device)
    OnStartObserving("onTransaction") {
      self.updates?.cancel()
      self.updates = Task.detached { [weak self] in
        for await result in StoreKit.Transaction.updates {
          guard let self else { return }
          self.sendEvent("onTransaction", await self.held.keep(result))
        }
      }
    }
    OnStopObserving("onTransaction") {
      self.updates?.cancel()
      self.updates = nil
    }
    OnDestroy {
      self.updates?.cancel()
    }

    /// the products as the App Store sells them here, those it has of the ids asked for, in one request (plan 461): each
    /// one's localized price and period, and its price as a plain decimal with its currency and the storefront's locale,
    /// so JavaScript can work out a month of the yearly price in the same money
    AsyncFunction("products") { (ids: [String]) async throws -> [[String: Any]] in
      try await Product.products(for: ids).map { product in
        var out: [String: Any] = [
          "id": product.id, "displayName": product.displayName, "displayPrice": product.displayPrice,
          // never .formatted(): a comma-decimal locale would give JavaScript a number it can't read
          "price": NSDecimalNumber(decimal: product.price).stringValue,
          "currency": product.priceFormatStyle.currencyCode,
          "locale": product.priceFormatStyle.locale.identifier(.bcp47),
        ]
        if let period = product.subscription?.subscriptionPeriod {
          out["periodValue"] = period.value
          out["periodUnit"] = Self.unit(period.unit)
        }
        return out
      }
    }

    /// StoreKit's purchase sheet, the transaction bound to Terno's purchase by its token
    AsyncFunction("purchase") { (id: String, token: String) async throws -> [String: Any] in
      guard let uuid = UUID(uuidString: token) else { throw BadToken() }
      guard let product = try await Product.products(for: [id]).first else { throw NoProduct() }
      let result: Product.PurchaseResult
      if #available(iOS 17.0, *), let scene = await Self.scene() {
        result = try await product.purchase(confirmIn: scene, options: [.appAccountToken(uuid)])
      } else {
        result = try await product.purchase(options: [.appAccountToken(uuid)])
      }
      switch result {
      case .success(let verification):
        return ["kind": "purchased", "transaction": await self.held.keep(verification)]
      case .pending:
        return ["kind": "pending"]
      case .userCancelled:
        return ["kind": "cancelled"]
      @unknown default:
        return ["kind": "cancelled"]
      }
    }

    /// every transaction StoreKit hasn't finished (sent at start, and again on a wake)
    AsyncFunction("unfinished") { () async -> [[String: Any]] in
      var out: [[String: Any]] = []
      for await result in StoreKit.Transaction.unfinished {
        out.append(await self.held.keep(result))
      }
      return out
    }

    /// Restore Purchases: the subscriptions this Apple ID holds now (after `sync`)
    AsyncFunction("current") { () async -> [[String: Any]] in
      var out: [[String: Any]] = []
      for await result in StoreKit.Transaction.currentEntitlements where result.unsafePayloadValue.productType == .autoRenewable {
        out.append(await self.held.keep(result))
      }
      return out
    }

    /// Restore only: the App Store asked for this Apple ID's purchases (it may ask for the password)
    AsyncFunction("sync") { () async throws in
      try await AppStore.sync()
    }

    /// finished once Terno's server has its final word on it
    AsyncFunction("finish") { (id: String) async in
      if let transaction = await self.held.take(id) {
        await transaction.finish()
        return
      }
      // one from an earlier run, never handed out in this one
      for await result in StoreKit.Transaction.unfinished where String(result.unsafePayloadValue.id) == id {
        await result.unsafePayloadValue.finish()
      }
    }

    /// iOS's own Manage Subscriptions sheet, for Pro bought here
    AsyncFunction("showManageSubscriptions") { () async throws in
      guard let scene = await Self.scene() else { throw NoScene() }
      try await AppStore.showManageSubscriptions(in: scene)
    }
  }

  @MainActor
  private static func scene() -> UIWindowScene? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
  }

  private static func unit(_ unit: Product.SubscriptionPeriod.Unit) -> String {
    switch unit {
    case .day: return "day"
    case .week: return "week"
    case .month: return "month"
    case .year: return "year"
    @unknown default: return "unknown"
    }
  }
}

/// the transactions handed out, kept until finished
private actor Held {
  private var transactions: [String: StoreKit.Transaction] = [:]

  /// a transaction as JavaScript gets it: StoreKit's id and the signed JWS (Terno's server verifies it, not this device)
  func keep(_ result: VerificationResult<StoreKit.Transaction>) -> [String: Any] {
    let transaction = result.unsafePayloadValue
    let id = String(transaction.id)
    transactions[id] = transaction
    return ["id": id, "jws": result.jwsRepresentation, "productId": transaction.productID]
  }

  func take(_ id: String) -> StoreKit.Transaction? {
    transactions.removeValue(forKey: id)
  }
}

private final class BadToken: Exception, @unchecked Sendable {
  override var reason: String { "The purchase's token isn't a UUID" }
}

private final class NoProduct: Exception, @unchecked Sendable {
  override var reason: String { "The App Store has no such product" }
}

private final class NoScene: Exception, @unchecked Sendable {
  override var reason: String { "No window to show the App Store's sheet in" }
}
