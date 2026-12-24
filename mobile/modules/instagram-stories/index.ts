import { requireOptionalNativeModule } from "expo";

interface InstagramStoriesModule {
  /**
   * Opens Instagram's story composer with `image` (a JPEG: a file:// address on iOS, a content:// one on Android) as the
   * whole background. `appId` is the Meta app's ID, which Instagram needs. False when Instagram isn't installed.
   */
  shareBackgroundImage(image: string, appId: string): Promise<boolean>;
}

/** The native module, or null where the app hasn't got it: Expo Go, or a build from before it was added. */
export function instagramStories(): InstagramStoriesModule | null {
  return requireOptionalNativeModule<InstagramStoriesModule>("InstagramStories");
}
