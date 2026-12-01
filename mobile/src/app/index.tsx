import { Redirect } from "expo-router";
import { useAuth } from "~/auth/AuthProvider";
import { AppHeader } from "~/ui/AppHeader";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";

/** Where the app opens: the door when signed in, else sign-in. A build without its env says so. */
export default function Index() {
  const { state } = useAuth();
  if (state.status === "unconfigured") {
    return (
      <>
        <AppHeader title="Sheltüh" />
        <Screen>
          <StateMessage alert title="This build isn’t set up" body={state.problems.join(" ")} />
        </Screen>
      </>
    );
  }
  return <Redirect href={state.status === "signed-in" ? "/door" : "/sign-in"} />;
}
