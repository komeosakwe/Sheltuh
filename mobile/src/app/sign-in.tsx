import { useLocalSearchParams, useRouter } from "expo-router";
import { SignInForm } from "~/auth/SignInForm";
import { AppHeader } from "~/ui/AppHeader";
import { Screen } from "~/ui/Screen";
import { AppText } from "~/ui/AppText";
import { TextLink } from "~/ui/TextLink";

export default function SignInScreen() {
  const router = useRouter();
  const { reset } = useLocalSearchParams<{ reset?: string }>();
  return (
    <>
      <AppHeader title="Sign in" />
      <Screen>
        <AppText variant="title">Door check-in</AppText>
        <AppText tone="muted">Sign in with your Sheltüh organiser account to check people in at your event.</AppText>
        <SignInForm
          notice={reset === "1" ? "Your password has been changed. Sign in with your new password." : undefined}
          onForgotPassword={() => router.push("/reset-password")}
        />
        <TextLink label="Acknowledgements" onPress={() => router.push("/acknowledgements")} />
      </Screen>
    </>
  );
}
