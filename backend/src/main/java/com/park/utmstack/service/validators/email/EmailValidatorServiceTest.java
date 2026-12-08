package com.park.utmstack.service.validators.email;

import com.park.utmstack.domain.UtmConfigurationParameter;
import org.junit.jupiter.api.Test;
import org.springframework.validation.BeanPropertyBindingResult;
import org.springframework.validation.Errors;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class EmailValidatorServiceTest {

    private final EmailValidatorService validator = new EmailValidatorService();

    private UtmConfigurationParameter emailListParam(String value, boolean required) {
        UtmConfigurationParameter param = new UtmConfigurationParameter();
        param.setConfParamShort("utmstack.alert.addressToNotifyAlerts");
        param.setConfParamDatatype("email_list");
        param.setConfParamRequired(required);
        param.setConfParamRegexp(EmailValidatorService.EMAIL_LIST_REGEXP);
        param.setConfParamValue(value);
        return param;
    }

    private Errors validate(UtmConfigurationParameter param) {
        Errors errors = new BeanPropertyBindingResult(param, "utmConfigurationParameter");
        validator.validate(param, errors);
        return errors;
    }

    @Test
    void allowsNullEmptyAndWhitespaceWhenOptional() {
        assertFalse(validate(emailListParam(null, false)).hasErrors());
        assertFalse(validate(emailListParam("", false)).hasErrors());
        assertFalse(validate(emailListParam("   \n\t  ", false)).hasErrors());
    }

    @Test
    void rejectsNullEmptyAndWhitespaceWhenRequired() {
        assertTrue(validate(emailListParam(null, true)).hasErrors());
        assertTrue(validate(emailListParam("", true)).hasErrors());
        assertTrue(validate(emailListParam("   ", true)).hasErrors());
    }

    @Test
    void acceptsValidSingleMultiLineAndPlusAddressedEmails() {
        assertFalse(validate(emailListParam("soc@example.com", false)).hasErrors());
        assertFalse(validate(emailListParam("soc+alerts@sub.example.co.uk", false)).hasErrors());
        assertFalse(validate(emailListParam("a@example.com, b@example.org", false)).hasErrors());
        assertFalse(validate(emailListParam(" a@example.com ,\n b+inc@example.org \n", false)).hasErrors());
    }

    @Test
    void rejectsMalformedEmailLists() {
        assertTrue(validate(emailListParam("not-an-email", false)).hasErrors());
        assertTrue(validate(emailListParam("a@example.com,", false)).hasErrors());
        assertTrue(validate(emailListParam(",a@example.com", false)).hasErrors());
        assertTrue(validate(emailListParam("a@example.com, bad", false)).hasErrors());
        assertTrue(validate(emailListParam("a@example..com", false)).hasErrors());
        assertTrue(validate(emailListParam("a@example.c", false)).hasErrors());
    }

    @Test
    void parsesAndNormalizesEmailListsCleanly() {
        assertEquals(List.of(), EmailValidatorService.parseEmailList(null));
        assertEquals(List.of(), EmailValidatorService.parseEmailList(""));
        assertEquals(List.of(), EmailValidatorService.parseEmailList("  \n\t "));
        assertEquals(
                List.of("soc+alerts@example.com", "oncall@example.org"),
                EmailValidatorService.parseEmailList(" soc+alerts@example.com ,\n\t oncall@example.org ")
        );
        assertEquals(
                List.of("valid@example.com"),
                EmailValidatorService.parseEmailList("valid@example.com, bad\r\nBcc:evil@example.com, not-an-email")
        );
        assertEquals("", EmailValidatorService.normalizeEmailList(null));
        assertEquals("", EmailValidatorService.normalizeEmailList("   "));
        assertEquals(
                "a@example.com, b@example.org",
                EmailValidatorService.normalizeEmailList(" a@example.com ,\n b@example.org ")
        );
    }
}
