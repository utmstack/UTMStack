package templates

const UserInvitedToTenant = `<!DOCTYPE html>
<html>
    <head>
        <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
        <title>{{.ProductName}}: you have been invited</title>
    </head>
    <body>
        <p>Dear {{.FirstName}},</p>
        <p>You have been invited to your {{.ProductName}} workspace. You already have an account with this email, so sign in with your usual credentials:</p>
        <p><a href="{{.LoginURL}}">{{.LoginURL}}</a></p>
        <p>Regards,<br/><em>The {{.ProductName}} Team</em></p>
    </body>
</html>
`
