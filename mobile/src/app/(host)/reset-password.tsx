import { useRouter } from "expo-router";
import { ResetPasswordForm } from "~/auth/ResetPasswordForm";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";

export default function ResetPasswordScreen() {
  const router = useRouter();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/sign-in"));
  return (
    <>
      <AppHeader title="Reset your password" back={{ label: "Sign in", onPress: back }} />
      <Screen>
        <AppText variant="title">Reset your password</AppText>
        <ResetPasswordForm onBack={back} onDone={() => router.replace({ pathname: "/sign-in", params: { reset: "1" } })} />
      </Screen>
    </>
  );
}
