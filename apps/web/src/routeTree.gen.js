import { Route as rootRouteImport } from "./routes/__root";
import { Route as IndexRouteImport } from "./routes/index";
import { Route as ConnectRouteImport } from "./routes/connect";
import { Route as GenieRouteImport } from "./routes/genie";
import { Route as LoginRouteImport } from "./routes/login";
import { Route as OrdersRouteImport } from "./routes/orders";
import { Route as SettingsRouteImport } from "./routes/settings";
import { Route as SignupRouteImport } from "./routes/signup";

const IndexRoute = IndexRouteImport.update({
  id: "/",
  path: "/",
  getParentRoute: () => rootRouteImport,
});
const ConnectRoute = ConnectRouteImport.update({
  id: "/connect",
  path: "/connect",
  getParentRoute: () => rootRouteImport,
});
const GenieRoute = GenieRouteImport.update({
  id: "/genie",
  path: "/genie",
  getParentRoute: () => rootRouteImport,
});
const LoginRoute = LoginRouteImport.update({
  id: "/login",
  path: "/login",
  getParentRoute: () => rootRouteImport,
});
const OrdersRoute = OrdersRouteImport.update({
  id: "/orders",
  path: "/orders",
  getParentRoute: () => rootRouteImport,
});
const SettingsRoute = SettingsRouteImport.update({
  id: "/settings",
  path: "/settings",
  getParentRoute: () => rootRouteImport,
});
const SignupRoute = SignupRouteImport.update({
  id: "/signup",
  path: "/signup",
  getParentRoute: () => rootRouteImport,
});

const rootRouteChildren = {
  IndexRoute,
  ConnectRoute,
  GenieRoute,
  LoginRoute,
  OrdersRoute,
  SettingsRoute,
  SignupRoute,
};

export const routeTree = rootRouteImport._addFileChildren(rootRouteChildren);
