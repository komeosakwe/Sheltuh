import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { FanHeader } from "~/fan/FanHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { useLeaveWhenSignedIn } from "./leave-account";
import { useAccountFlow } from "./MemberProvider";

/**
 * A fan account screen (sign in, create an account, confirm the email, reset the password): Back, the screen's
 * heading, its form. Once an account is signed in, the account screens close and the sign-in is said
 * (useLeaveWhenSignedIn). While any is open, a save or follow the sign-in prompt was opened for waits for the
 * sign-in (useAccountFlow).
 */
export function AccountScreen({
  title,
  onBack,
  stayWhileSignedIn = false,
  signedInAnnouncement,
  children,
}: {
  title: string;
  onBack?: () => void;
  /** A signed-in account opened it on purpose (confirming its email): it doesn't close on being signed in. */
  stayWhileSignedIn?: boolean;
  /** Said once a sign-in here closes the account screens ("You’re signed in." unless given). */
  signedInAnnouncement?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  useAccountFlow();
  useLeaveWhenSignedIn(!stayWhileSignedIn, signedInAnnouncement);
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/")));
  return (
    <>
      <FanHeader onBack={back} />
      <Screen>
        <AppText variant="title" accessibilityRole="header">
          {title}
        </AppText>
        {children}
      </Screen>
    </>
  );
}
