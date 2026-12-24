import ExpoModulesCore
import UIKit

/// Meta's "Sharing to Stories" on iOS: the image goes on the pasteboard under Instagram's own key, then its
/// `instagram-stories` address opens the composer, which reads it.
public class InstagramStoriesModule: Module {
  public func definition() -> ModuleDefinition {
    Name("InstagramStories")

    // Answers false, with the pasteboard untouched, when Instagram isn't installed or the image can't be read.
    AsyncFunction("shareBackgroundImage") { (image: URL, appId: String, promise: Promise) in
      var address = URLComponents()
      address.scheme = "instagram-stories"
      address.host = "share"
      address.queryItems = [URLQueryItem(name: "source_application", value: appId)]

      // canOpenURL needs `instagram-stories` in LSApplicationQueriesSchemes (app.config.ts).
      guard let url = address.url, UIApplication.shared.canOpenURL(url), let data = try? Data(contentsOf: image) else {
        promise.resolve(false)
        return
      }

      let item: [String: Any] = ["com.instagram.sharedSticker.backgroundImage": data]
      UIPasteboard.general.setItems([item], options: [.expirationDate: Date().addingTimeInterval(5 * 60)])
      UIApplication.shared.open(url, options: [:]) { opened in
        promise.resolve(opened)
      }
    }
    .runOnQueue(.main)
  }
}
