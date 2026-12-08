import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { FanHeader } from "~/fan/FanHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { useLeaveWhenSignedIn } from "./leave-account";

/**
 * A fan account screen (sign in, create an account, confirm the email, reset the password): Back, the screen's
 * heading, its form. Once an account is signed in, the account screens close (useLeaveWhenSignedIn).
 */
export function AccountScreen({
  title,
  onBack,
  stayWhileSignedIn = false,
  children,
}: {
  title: string;
  onBack?: () => void;
  /** A signed-in account opened it on purpose (confirming its email): it doesn't close on being signed in. */
  stayWhileSignedIn?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  useLeaveWhenSignedIn(!stayWhileSignedIn);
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
